// Run: mongosh "<MONGO_URI>" --file queries/part4_indexes.js

const tracks = db.getSiblingDB("spotify").tracks;

function collectPlan(node, result = { stages: new Set(), indexes: new Set() }) {
  if (!node || typeof node !== "object") return result;
  if (node.stage) result.stages.add(node.stage);
  if (node.indexName) result.indexes.add(node.indexName);

  ["inputStage", "outerStage", "innerStage", "queryPlan", "winningPlan", "executionStages"].forEach((key) => {
    collectPlan(node[key], result);
  });
  ["inputStages", "shards"].forEach((key) => {
    if (Array.isArray(node[key])) node[key].forEach((child) => collectPlan(child, result));
  });
  return result;
}

function compactExplain(label, explain) {
  const planned = collectPlan(explain.queryPlanner?.winningPlan);
  const executed = collectPlan(explain.executionStats?.executionStages);
  return {
    label,
    stages: [...new Set([...planned.stages, ...executed.stages])],
    indexes: [...new Set([...planned.indexes, ...executed.indexes])],
    nReturned: explain.executionStats?.nReturned,
    totalKeysExamined: explain.executionStats?.totalKeysExamined,
    totalDocsExamined: explain.executionStats?.totalDocsExamined,
    executionTimeMillis: explain.executionStats?.executionTimeMillis,
  };
}

function evidence(label, query) {
  print(`\n${label}`);
  printjson(compactExplain(label, query.explain("executionStats")));
}

if (!tracks) throw new Error("spotify.tracks не знайдено. Індеки без даних - це музей порожніх полиць.");

// Start from a known baseline. This drops only non-_id indexes on this homework collection.
tracks.dropIndexes();
print("Початковий набір індексів:");
printjson(tracks.getIndexes());

const popDance = {
  track_genre: "pop",
  "audio_features.danceability": { $gte: 0.7 },
};

evidence("1. До створення індексу", tracks.find(popDance).sort({ popularity: -1 }));

tracks.createIndex(
  { track_genre: 1, popularity: -1, "audio_features.danceability": 1 },
  { name: "ix_popularity_by_genre" },
);
evidence("1. Після створення індексу", tracks.find(popDance).sort({ popularity: -1 }));

tracks.createIndex(
  { explicit: 1, "audio_features.speechiness": 1, "audio_features.instrumentalness": -1 },
  { name: "ix_quiet_work" },
);

const workMusic = {
  explicit: false,
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
};
evidence("2. Індекс для робочого фільтра", tracks.find(workMusic));

const coveredFilter = { track_genre: "pop", popularity: { $gte: 70 } };
evidence("3. Оригінальний запит: не covered", tracks.find(coveredFilter));
evidence(
  "3. Проєкція тільки з індексу: covered",
  tracks.find(coveredFilter, {
    _id: 0,
    track_genre: 1,
    popularity: 1,
    "audio_features.danceability": 1,
  }),
);

print("Фінальний набір індексів:");
printjson(tracks.getIndexes());
