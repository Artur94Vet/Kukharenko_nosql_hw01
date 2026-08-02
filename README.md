# arthur_nosql_1

Spotify Tracks Dataset у MongoDB Atlas: від CSV до чистої схеми, аналітики та індексів. Робота відтворювана: дані імпортуються заново, схема будується pipeline, висновки мають числа. База не телепат, тому порядок запуску важливий.

## Вміст

```text
.
├── .env.example
├── .gitignore
├── requirements.txt
├── scripts/
│   ├── 01_load_data.py
│   └── 02_transform.js
├── queries/
│   ├── part2_queries.js
│   ├── part3_aggregations.js
│   └── part4_indexes.js
└── README.md
```

`.env`, віртуальне середовище, датасет та журнали запуску виключені з Git. Рядок підключення не є художнім твором, його не треба публікувати.

## Швидкий старт

1. Створити MongoDB Atlas M0 cluster, database user і додати власний IP у Network Access.
2. Завантажити Spotify Tracks Dataset і зберегти файл як `dataset.csv` у корені проєкту.
3. Створити `.env` за прикладом `.env.example`:

```env
MONGO_URI=mongodb+srv://user:password@cluster.mongodb.net/
MONGO_DB=spotify
CSV_PATH=dataset.csv
BATCH_SIZE=4000
```

4. Встановити залежності та послідовно виконати роботу:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

python scripts/01_load_data.py
$env:MONGO_URI = (Get-Content .env | Where-Object { $_ -match '^MONGO_URI=' }) -replace '^MONGO_URI=', ''
mongosh $env:MONGO_URI --file scripts/02_transform.js
mongosh $env:MONGO_URI --file queries/part2_queries.js
mongosh $env:MONGO_URI --file queries/part3_aggregations.js
mongosh $env:MONGO_URI --file queries/part4_indexes.js
```

## Частина 1. Завантаження та схема

CSV має 114000 рядків. Один запис без назви або виконавця не проходить перевірку, тому в `tracks_raw` зберігається 113999 документів. Pipeline створює таку саму кількість документів у `tracks`.

```json
{
  "track_id": "5SuOikwiRyPMVoIQDJUgSV",
  "track_name": "Comedy",
  "album_name": "Comedy",
  "explicit": false,
  "popularity": 73,
  "duration_ms": 230666,
  "duration_sec": 230.7,
  "track_genre": "acoustic",
  "popularity_tier": "high",
  "artists": ["Gen Hoshino"],
  "audio_features": {
    "danceability": 0.676,
    "energy": 0.461,
    "loudness": -6.746,
    "speechiness": 0.143,
    "acousticness": 0.0322,
    "instrumentalness": 0.00000101,
    "liveness": 0.358,
    "valence": 0.715,
    "tempo": 87.917,
    "key": 1,
    "mode": 0,
    "time_signature": 4
  }
}
```

### Теоретичні відповіді

**Чому `audio_features` вкладений?** Поля `tempo`, `energy`, `valence` та інші є одним профілем звуку одного треку. У вкладеному об'єкті вони не змішуються з метаданими на кшталт `album_name` або `explicit`; запити залишаються точними: наприклад, `"audio_features.energy"`. Це вигідно, коли характеристики належать треку та зазвичай читаються разом. Вкладення стає проблемою, якщо підоб'єкт безмежно росте, оновлюється незалежно або має окрему сутність та зв'язки. Тут нічого з цього не відбувається.

**Чому `artists` - масив?** Один трек може належати кільком виконавцям. Масив дає природні запити `{ artists: "Rema" }`, `$all` для спільних артистів, `$size` для кількості виконавців та `$unwind` для статистики по кожному з них. Рядок із `;` перетворив би кожне таке питання на розбір тексту. А база даних усе ж заслуговує на кращу долю.

**Що роблять `$out` і `$merge`?** `$out` записує весь результат aggregation pipeline у цільову колекцію та повністю її замінює. Саме це потрібно, коли `tracks` щоразу перебудовується з `tracks_raw`. `$merge` зливає результати з уже наявною колекцією за заданою поведінкою `whenMatched` і `whenNotMatched`; його обирають для інкрементальних оновлень. Повна переіндексація схеми - територія `$out`, дозавантаження нових порцій - територія `$merge`.

## Частина 2. Запити

`queries/part2_queries.js` реалізує чотири потрібні сценарії:

| Запит | Підхід |
| --- | --- |
| Треки для вечірки | Вкладені `danceability`, `energy` та діапазон `duration_ms`. |
| Популярні виконавці | `$unwind`, `$group`, `$min`, `$avg`, `$match`. |
| Темпові викиди | `$avg`, `$stdDevPop`, поріг `mean + 2 * stddev`. |
| Фонова робота | Комбінація `loudness`, `speechiness`, `instrumentalness`, `explicit`. |

### Теоретичні відповіді

**Навіщо `$unwind`?** Він перетворює один документ із масивом на потік документів, по одному для кожного елемента. Після `$unwind: "$artists"` трек з двома артистами бере участь у статистиці обох. Без етапу масив став би одним значенням групування, а не двома виконавцями.

**`$stdDevPop` проти `$stdDevSamp`.** `$stdDevPop` ділить суму квадратів відхилень на `N`, бо дані трактуються як повна популяція. `$stdDevSamp` застосовує поправку вибірки та ділить на `N - 1`. У колекції є всі доступні треки кожного жанру з цього датасету, тому для задачі нетипових темпів коректний `$stdDevPop`.

## Частина 3. Аналітика

`queries/part3_aggregations.js` містить обов'язкові три pipeline і окремий pipeline з `$lookup` + `$unwind`: він порівнює популярні треки із середньою танцювальністю свого жанру.

### Теоретичні відповіді

**Поріг для топу артистів.** Зниження порогу з 5 треків до 1 дозволить одиничному хіту винести виконавця в топ, тому рейтинг стане шумним. Вимога понад 50 треків, навпаки, залишить переважно великий каталог і відсіє виконавців із невеликою, але стабільно якісною дискографією. Поріг 5 - практичний мінімум, який вимагає повторюваного результату.

**Поріг для жанрів.** При 50 замість 100 до рейтингу можуть увійти малі жанри. Середнє по 50 треках менш стабільне: кілька незвично танцювальних композицій сильніше зсувають підсумок. Результат може не змінитися на конкретному датасеті, але його статистична надійність нижча. Поріг 100 захищає висновок від випадкової вдачі.

## Частина 4. Індекси та `explain()`

Скрипт `queries/part4_indexes.js` спочатку прибирає лише користувацькі індекси з `spotify.tracks`, щоб отримати чесний baseline, а потім створює два складені індекси.

### Запит 1: жанр, сортування, діапазон

```js
db.tracks.createIndex(
  { track_genre: 1, popularity: -1, "audio_features.danceability": 1 },
  { name: "ix_popularity_by_genre" }
);
```

Порядок відповідає ESR: equality (`track_genre`), sort (`popularity`), range (`danceability`). Він дає MongoDB змогу відфільтрувати жанр і зберегти порядок сортування в індексі до перевірки діапазону.

### Запит 2: музика для роботи

```js
db.tracks.createIndex(
  { explicit: 1, "audio_features.speechiness": 1, "audio_features.instrumentalness": -1 },
  { name: "ix_quiet_work" }
);
```

`explicit` поставлено першим як точний фільтр. Далі ідуть числові умови. Дві range-умови не можуть стати безкоштовними, зате план перестає починати роботу з читання всієї колекції.

### Теоретичні відповіді

**Що змінюється в плані після індексу?** До створення `ix_popularity_by_genre` сервер виконує `COLLSCAN`, перевіряє кожен документ та окремо сортує результат (`SORT`). Після створення індексу з'являється `IXSCAN`, а кількість переглянутих документів різко зменшується. Нижче зафіксовано фактичні показники запуску.

**Як перевірити використання індексу?** У `explain("executionStats")` має бути stage `IXSCAN` і назва потрібного індексу в `indexes`; `totalDocsExamined` повинен бути істотно меншим за розмір колекції. `COLLSCAN` означає послідовне читання всіх документів. Ці поля наведені у фрагменті термінального виводу нижче.

### Covered query

Оригінальний запит не є covered query:

```js
db.tracks.find({ track_genre: "pop", popularity: { $gte: 70 } });
```

Без проєкції MongoDB має повернути весь документ разом із `_id`, `track_name`, `artists` і рештою полів, яких немає у `ix_popularity_by_genre`. Тому план містить `FETCH`. Покривний варіант просить тільки поля індексу і явно виключає `_id`:

```js
db.tracks.find(
  { track_genre: "pop", popularity: { $gte: 70 } },
  { _id: 0, track_genre: 1, popularity: 1, "audio_features.danceability": 1 }
);
```

У ньому `totalDocsExamined: 0`: відповідь отримана з індексу без читання документів колекції. Це прямий доказ covered query, а не просто гарне слово у звіті.

## Фактичні результати запуску

Після виконання скриптів `tracks_raw` та `tracks` містили по **113999** документів. Нижче наведено контрольні результати `part2`, `part3` і `part4`. Це саме вивід термінала, а не очікування за мотивами оптимізму.

| Частина 2 | Перевірений результат |
| --- | --- |
| Вечірка | 20 рядків; перший: `Calm Down (with Selena Gomez)`, popularity `92`, danceability `0.801`, energy `0.806`. |
| Усі треки популярні | 20 рядків; перший: `Harry Styles`, 3 треки, мінімальна popularity `89`, середня `92.0`. |
| Темпові викиди | 112 жанрів з outlier-треками; `acoustic`: avg tempo `119.0`, поріг `178.5`. |
| Робочий фон | 20 рядків; перший: `everything i wanted` - Billie Eilish, popularity `86`. |

| Частина 3 | Перевірений результат |
| --- | --- |
| Топ артистів | 10 рядків; перша `Olivia Rodrigo`: 5 треків, середня popularity `87.4`. |
| Настрої | `happy: 43404`, `angry: 38761`, `sad: 23086`, `calm: 8748`. |
| Танцювальні жанри | 10 рядків; перший `kids`: danceability `0.779`, energy `0.613`, valence `0.681`, 1000 треків. |
| `$lookup` + `$unwind` | 20 рядків; перший `Glue` - Bicep: різниця danceability до профілю жанру `0.485`. |

Ключовий вивід `queries/part4_indexes.js`:

```text
1. До створення індексу
  stages: SORT, COLLSCAN
  indexes: []
  nReturned: 354
  totalKeysExamined: 0
  totalDocsExamined: 113999
  executionTimeMillis: 82

1. Після створення індексу
  stages: FETCH, IXSCAN
  indexes: ix_popularity_by_genre
  nReturned: 354
  totalKeysExamined: 412
  totalDocsExamined: 354
  executionTimeMillis: 2

2. Індекс для робочого фільтра
  stages: FETCH, IXSCAN
  indexes: ix_quiet_work
  nReturned: 16141
  totalKeysExamined: 16921
  totalDocsExamined: 16141
  executionTimeMillis: 45

3. Оригінальний запит: не covered
  stages: FETCH, IXSCAN
  indexes: ix_popularity_by_genre
  nReturned: 317
  totalKeysExamined: 317
  totalDocsExamined: 317

3. Проєкція тільки з індексу: covered
  stages: PROJECTION_DEFAULT, IXSCAN
  indexes: ix_popularity_by_genre
  nReturned: 317
  totalKeysExamined: 317
  totalDocsExamined: 0
  executionTimeMillis: 1
```
