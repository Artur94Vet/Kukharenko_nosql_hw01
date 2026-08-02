// Run: mongosh "<MONGO_URI>" --file queries/part2_queries.js

const tracks = db.getSiblingDB("spotify").tracks;

function show(title, result) {
  const rows = result.toArray();
  print(`\n${title}`);
  print("=".repeat(title.length));
  printjson(rows);
  print(`Кількість рядків: ${rows.length}`);
}

show("1. Треки для вечірки", tracks.find(
  {
    "audio_features.danceability": { $gt: 0.7 },
    "audio_features.energy": { $gt: 0.7 },
    duration_ms: { $gte: 180000, $lte: 300000 },
  },
  {
    _id: 0,
    track_name: 1,
    artists: 1,
    track_genre: 1,
    popularity: 1,
    duration_ms: 1,
    "audio_features.danceability": 1,
    "audio_features.energy": 1,
  },
).sort({ popularity: -1, track_name: 1 }).limit(20));

show("2. Виконавці, у яких усі треки популярні", tracks.aggregate([
  { $unwind: "$artists" },
  {
    $group: {
      _id: "$artists",
      tracks_total: { $sum: 1 },
      min_popularity: { $min: "$popularity" },
      avg_popularity: { $avg: "$popularity" },
    },
  },
  { $match: { tracks_total: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  {
    $project: {
      _id: 0,
      artist: "$_id",
      tracks_total: 1,
      min_popularity: 1,
      avg_popularity: { $round: ["$avg_popularity", 1] },
    },
  },
  { $sort: { avg_popularity: -1, min_popularity: -1, artist: 1 } },
  { $limit: 20 },
]));

show("3. Нетипово швидкі треки за жанрами", tracks.aggregate([
  {
    $group: {
      _id: "$track_genre",
      tempo_mean: { $avg: "$audio_features.tempo" },
      tempo_stddev: { $stdDevPop: "$audio_features.tempo" },
      tracks: {
        $push: {
          track_name: "$track_name",
          popularity: "$popularity",
          artists: "$artists",
          audio_features: { tempo: "$audio_features.tempo" },
        },
      },
    },
  },
  { $set: { outlier_threshold: { $add: ["$tempo_mean", { $multiply: [2, "$tempo_stddev"] }] } } },
  {
    $project: {
      _id: 0,
      genre: "$_id",
      avg_tempo: { $round: ["$tempo_mean", 1] },
      outlier_threshold: { $round: ["$outlier_threshold", 1] },
      outlier_tracks: {
        $filter: {
          input: "$tracks",
          as: "track",
          cond: { $gt: ["$$track.audio_features.tempo", "$outlier_threshold"] },
        },
      },
    },
  },
  { $match: { "outlier_tracks.0": { $exists: true } } },
  { $sort: { genre: 1 } },
], { allowDiskUse: true }));

show("4. Треки для зосередженої роботи", tracks.find(
  {
    explicit: false,
    "audio_features.loudness": { $lt: -10 },
    "audio_features.speechiness": { $lt: 0.1 },
    "audio_features.instrumentalness": { $gt: 0.5 },
  },
  {
    _id: 0,
    track_name: 1,
    artists: 1,
    track_genre: 1,
    popularity: 1,
    "audio_features.loudness": 1,
    "audio_features.speechiness": 1,
    "audio_features.instrumentalness": 1,
  },
).sort({ popularity: -1, "audio_features.loudness": 1 }).limit(20));
