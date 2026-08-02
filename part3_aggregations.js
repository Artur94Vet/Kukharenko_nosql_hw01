// Run: mongosh "<MONGO_URI>" --file queries/part3_aggregations.js

const spotify = db.getSiblingDB("spotify");
const tracks = spotify.tracks;

function report(title, cursor) {
  const rows = cursor.toArray();
  print(`\n${title}`);
  print("-".repeat(title.length));
  printjson(rows);
  print(`Результатів: ${rows.length}`);
}

report("1. Топ-10 виконавців за середньою популярністю", tracks.aggregate([
  { $unwind: "$artists" },
  { $group: { _id: "$artists", tracks_total: { $sum: 1 }, popularity_avg: { $avg: "$popularity" } } },
  { $match: { tracks_total: { $gte: 5 } } },
  {
    $project: {
      _id: 0,
      artist: "$_id",
      tracks_total: 1,
      popularity_avg: { $round: ["$popularity_avg", 1] },
    },
  },
  { $sort: { popularity_avg: -1, tracks_total: -1, artist: 1 } },
  { $limit: 10 },
]));

report("2. Розподіл треків за настроєм", tracks.aggregate([
  {
    $set: {
      mood: {
        $switch: {
          branches: [
            {
              case: { $and: [{ $gte: ["$audio_features.valence", 0.5] }, { $gte: ["$audio_features.energy", 0.5] }] },
              then: "happy",
            },
            {
              case: { $and: [{ $lt: ["$audio_features.valence", 0.5] }, { $gte: ["$audio_features.energy", 0.5] }] },
              then: "angry",
            },
            {
              case: { $and: [{ $gte: ["$audio_features.valence", 0.5] }, { $lt: ["$audio_features.energy", 0.5] }] },
              then: "calm",
            },
          ],
          default: "sad",
        },
      },
    },
  },
  { $group: { _id: "$mood", tracks_total: { $sum: 1 } } },
  { $project: { _id: 0, mood: "$_id", tracks_total: 1 } },
  { $sort: { tracks_total: -1, mood: 1 } },
]));

report("3. Найбільш танцювальні жанри", tracks.aggregate([
  {
    $group: {
      _id: "$track_genre",
      tracks_total: { $sum: 1 },
      avg_danceability: { $avg: "$audio_features.danceability" },
      avg_energy: { $avg: "$audio_features.energy" },
      avg_valence: { $avg: "$audio_features.valence" },
    },
  },
  { $match: { tracks_total: { $gte: 100 } } },
  {
    $project: {
      _id: 0,
      genre: "$_id",
      tracks_total: 1,
      avg_danceability: { $round: ["$avg_danceability", 3] },
      avg_energy: { $round: ["$avg_energy", 3] },
      avg_valence: { $round: ["$avg_valence", 3] },
    },
  },
  { $sort: { avg_danceability: -1, avg_energy: -1, genre: 1 } },
  { $limit: 10 },
]));

// The helper collection makes $lookup visible and repeatable, rather than magical.
spotify.genre_baselines.drop();
tracks.aggregate([
  {
    $group: {
      _id: "$track_genre",
      tracks_total: { $sum: 1 },
      avg_danceability: { $avg: "$audio_features.danceability" },
      avg_energy: { $avg: "$audio_features.energy" },
    },
  },
  { $match: { tracks_total: { $gte: 100 } } },
  { $project: { _id: 0, genre: "$_id", tracks_total: 1, avg_danceability: 1, avg_energy: 1 } },
  { $out: "genre_baselines" },
]);
spotify.genre_baselines.createIndex({ genre: 1 }, { name: "ix_baseline_genre" });

report("4. Треки проти середнього профілю жанру ($lookup + $unwind)", tracks.aggregate([
  { $match: { popularity: { $gte: 70 } } },
  {
    $lookup: {
      from: "genre_baselines",
      localField: "track_genre",
      foreignField: "genre",
      as: "baseline",
    },
  },
  { $unwind: "$baseline" },
  {
    $project: {
      _id: 0,
      track_name: 1,
      artists: 1,
      genre: "$track_genre",
      popularity: 1,
      danceability: "$audio_features.danceability",
      genre_danceability: { $round: ["$baseline.avg_danceability", 3] },
      danceability_difference: {
        $round: [{ $subtract: ["$audio_features.danceability", "$baseline.avg_danceability"] }, 3],
      },
    },
  },
  { $sort: { danceability_difference: -1, popularity: -1, track_name: 1 } },
  { $limit: 20 },
]));

spotify.genre_baselines.drop();
