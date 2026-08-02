// Run: mongosh "<MONGO_URI>" --file scripts/02_transform.js

const database = db.getSiblingDB("spotify");
const rawName = "tracks_raw";
const targetName = "tracks";

if (!database.getCollectionNames().includes(rawName)) {
  throw new Error(`Колекція spotify.${rawName} відсутня. Спершу запустіть 01_load_data.py.`);
}

print(`Перебудовую spotify.${targetName} з первинних даних.`);
database[targetName].drop();

database[rawName].aggregate([
  {
    $project: {
      track_id: 1,
      track_name: 1,
      album_name: 1,
      explicit: 1,
      popularity: 1,
      duration_ms: 1,
      track_genre: 1,
      artists_text: "$artists",
      audio_features: {
        danceability: "$danceability",
        energy: "$energy",
        loudness: "$loudness",
        speechiness: "$speechiness",
        acousticness: "$acousticness",
        instrumentalness: "$instrumentalness",
        liveness: "$liveness",
        valence: "$valence",
        tempo: "$tempo",
        key: "$key",
        mode: "$mode",
        time_signature: "$time_signature",
      },
    },
  },
  {
    $set: {
      artists: {
        $filter: {
          input: {
            $map: {
              input: { $split: ["$artists_text", ";"] },
              as: "artist",
              in: { $trim: { input: "$$artist" } },
            },
          },
          as: "artist",
          cond: { $ne: ["$$artist", ""] },
        },
      },
      duration_sec: { $round: [{ $divide: ["$duration_ms", 1000] }, 1] },
      popularity_tier: {
        $switch: {
          branches: [
            { case: { $gte: ["$popularity", 70] }, then: "high" },
            { case: { $gte: ["$popularity", 40] }, then: "medium" },
          ],
          default: "low",
        },
      },
    },
  },
  { $unset: "artists_text" },
  // $out materializes a full, reproducible replacement. No half-finished schemas linger around.
  { $out: targetName },
], { allowDiskUse: true });

const count = database[targetName].countDocuments({});
print(`Готово: spotify.${targetName} містить ${count} документів.`);
print("Перевірочний документ:");
printjson(database[targetName].findOne());
