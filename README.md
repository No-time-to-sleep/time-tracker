# Дела

Минималистичный трекер дел с таймером, паузой, повторами и отчётом.

Сайт: https://no-time-to-sleep.github.io/time-tracker/

## Как устроено

- `index.html`, `styles.css`, `js/` — приложение (PWA, работает офлайн после первого открытия).
- `data.json` — задачи, пункты, расписания, записи таймера и отметки. Приложение пишет сюда через GitHub Contents API с fine-grained token (хранится только в браузере).
- `reports/all.txt` — весь отчёт в компактном формате.
- `reports/days/YYYY-MM-DD.txt` — отчёт за конкретный день.
- `.github/workflows/reports.yml` — пересобирает отчёты после изменения `data.json`.

## Ссылки для ИИ

- Весь отчёт: https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/reports/all.txt
- День: `https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/reports/days/2026-12-20.txt`
- Данные: https://raw.githubusercontent.com/No-time-to-sleep/time-tracker/main/data.json

Формат строки отчёта: `дата;день;событие;начало;окончание;длительность;средняя;статус`.
Для последних X дней ИИ берёт `reports/all.txt` и отбирает строки по дате.
