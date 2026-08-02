"""Load the Spotify CSV into spotify.tracks_raw without making the data vague."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
from typing import Any

import pandas as pd
from dotenv import load_dotenv
from pymongo import MongoClient
from tqdm import tqdm


RAW_COLLECTION = "tracks_raw"
REQUIRED_COLUMNS = (
    "track_id", "artists", "album_name", "track_name", "popularity", "duration_ms",
    "explicit", "danceability", "energy", "key", "loudness", "mode", "speechiness",
    "acousticness", "instrumentalness", "liveness", "valence", "tempo",
    "time_signature", "track_genre",
)
INT_COLUMNS = ("popularity", "duration_ms", "key", "mode", "time_signature")
FLOAT_COLUMNS = (
    "danceability", "energy", "loudness", "speechiness", "acousticness",
    "instrumentalness", "liveness", "valence", "tempo",
)


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Завантажити підготовлений Spotify CSV у MongoDB.")
    parser.add_argument("--csv", default=os.getenv("CSV_PATH", "dataset.csv"))
    parser.add_argument("--database", default=os.getenv("MONGO_DB", "spotify"))
    parser.add_argument("--batch-size", type=int, default=int(os.getenv("BATCH_SIZE", "4000")))
    return parser.parse_args()


def as_bool(value: Any) -> bool:
    text = str(value).strip().lower()
    if text in {"true", "1", "yes"}:
        return True
    if text in {"false", "0", "no"}:
        return False
    raise ValueError(f"explicit має бути булевим значенням, отримано {value!r}")


def prepare_records(csv_path: Path) -> list[dict[str, Any]]:
    if not csv_path.is_file():
        raise FileNotFoundError(f"CSV не знайдено: {csv_path}")

    frame = pd.read_csv(csv_path, low_memory=False)
    unnamed = [column for column in frame.columns if not str(column).strip() or str(column).startswith("Unnamed:")]
    frame = frame.drop(columns=unnamed)

    absent = sorted(set(REQUIRED_COLUMNS).difference(frame.columns))
    if absent:
        raise ValueError(f"У CSV бракує обов'язкових колонок: {absent}")

    before = len(frame)
    frame = frame.loc[:, list(REQUIRED_COLUMNS)].dropna(subset=["track_name", "artists"]).copy()
    discarded = before - len(frame)

    frame["explicit"] = frame["explicit"].map(as_bool)
    for column in INT_COLUMNS:
        frame[column] = pd.to_numeric(frame[column], errors="raise").astype(int)
    for column in FLOAT_COLUMNS:
        frame[column] = pd.to_numeric(frame[column], errors="raise").astype(float)

    print(f"Рядків у CSV: {before}")
    print(f"Відхилено без назви або виконавця: {discarded}")
    print(f"Записів до вставки: {len(frame)}")
    # None зрозуміліший для BSON, ніж інколи випадковий NaN. Дані люблять визначеність.
    return frame.where(pd.notna(frame), None).to_dict("records")


def insert_in_batches(collection: Any, records: list[dict[str, Any]], size: int) -> None:
    if size <= 0:
        raise ValueError("Розмір batch має бути більшим за нуль")
    if not records:
        raise RuntimeError("Після очищення не залишилось жодного запису")

    for start in tqdm(range(0, len(records), size), desc="Вставка у MongoDB"):
        collection.insert_many(records[start : start + size], ordered=False)


def main() -> None:
    load_dotenv()
    opts = arguments()
    uri = os.getenv("MONGO_URI")
    if not uri:
        raise RuntimeError("MONGO_URI відсутній. Додайте його до .env, а не до коду.")

    records = prepare_records(Path(opts.csv).resolve())
    with MongoClient(uri, appname="arthur-ht01-loader") as client:
        client.admin.command("ping")
        collection = client[opts.database][RAW_COLLECTION]
        print(f"Очищаю {opts.database}.{RAW_COLLECTION} перед контрольним імпортом")
        collection.drop()
        insert_in_batches(collection, records, opts.batch_size)

        loaded = collection.count_documents({})
        print(f"Вставлено документів: {loaded}")
        print("Перевірочний документ:")
        print(collection.find_one({}, {"_id": 0}))


if __name__ == "__main__":
    main()
