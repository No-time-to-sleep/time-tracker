# Дела

Минималистичный трекер дел с таймером, паузой, повторами и отчётом.

Сайт: https://no-time-to-sleep.github.io/time-tracker/

## Как устроено

- `index.html`, `styles.css`, `js/` — приложение (PWA, работает офлайн после первого открытия).
- `data.json` — задачи, пункты, расписания, записи таймера и отметки. Приложение пишет сюда через GitHub Contents API с токеном, который хранится только в браузере.
- `reports/all.txt` — весь отчёт в компактном формате.
- `reports/days/YYYY-MM-DD.txt` — отчёт за конкретный день.
- `.github/workflows/reports.yml` — пересобирает отчёты после изменения `data.json`.

## Вход через GitHub

В настройках приложения нажми «Войти через GitHub». Вход идёт через OAuth Device Flow: GitHub показывает одноразовый код, его нужно ввести на `github.com/login/device` и разрешить доступ приложению «Дела».

Чтобы вход работал, нужно один раз создать OAuth-приложение GitHub:

1. Открыть https://github.com/settings/applications/new под аккаунтом `No-time-to-sleep`.
2. Application name: «Дела».
3. Homepage URL и Authorization callback URL: `https://no-time-to-sleep.github.io/time-tracker/`.
4. Поставить галочку Enable Device Flow и нажать Register application.
5. Скопировать Client ID и вставить его в настройки приложения (или передать для прошивки в код).

Запросы к GitHub идут через небольшой прокси `https://dela-api.notimetosleep.pro` (Cloudflare Worker без хранения данных), потому что GitHub не отдаёт CORS браузеру. Секретов в прокси нет.

Запасной вариант — fine-grained token с правом Contents: Read and write на этот репозиторий; его можно вставить в настройках в разделе «Вставить токен вручную».

Токен хранится только в localStorage браузера и в репозиторий не попадает. На каждом устройстве вход выполняется один раз.

## Ссылки для ИИ

- Весь отчёт: https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/reports/all.txt
- День: `https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/reports/days/2026-12-20.txt`
- Данные: https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/data.json

Формат строки отчёта: `дата;день;событие;начало;окончание;длительность;средняя;статус`.

Для последних X дней ИИ берёт `reports/all.txt` и отбирает строки по дате. Пример запроса: «Возьми https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/reports/all.txt и проанализируй записи за последние 7 дней: что заняло больше всего времени, где я медленнее обычного».
