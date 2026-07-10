# Мини-CRM «Доступное Право»

Прототип рабочего места юриста: список дел, заведение клиента, перевод дела по стадиям
`Новый → В работе → Закрыт`, счётчик по стадиям, уведомление юристу в Telegram при новом деле.

**Стек:** React (Vite) · Supabase (Postgres + REST + RLS) · Vercel · n8n → Telegram.

---

## 1. Supabase

1. Создать проект (или снять с паузы существующий).
2. SQL Editor → выполнить содержимое `schema.sql`.
3. Settings → API → скопировать **Project URL** и **anon public key**.

RLS включён. Политики открыты для роли `anon` — это осознанное решение для прототипа:
задание не требует авторизации юриста. В продакшене политики скоупятся по `auth.uid()`.

## 2. Локальный запуск

```bash
npm install
cp .env.example .env.local   # вписать URL и anon key
npm run dev
```

## 3. Уведомление в Telegram

### Основной путь: Supabase Database Webhook

Уведомление уходит с сервера Supabase. URL вебхука не попадает в бандл, CORS не нужен,
и сообщение придёт даже если клиента завели напрямую в SQL.

**n8n:**
1. Нода **Webhook** → метод `POST`, скопировать Production URL.
2. Нода **Telegram → Send Message**:
   - Chat ID — id юриста (узнать через `@userinfobot`).
   - Text (expression):
     ```
     🆕 Новое дело
     Клиент: {{ $json.body.record.name }}
     Телефон: {{ $json.body.record.phone }}
     Стадия: Новый
     ```
3. Activate workflow.

**Supabase:** Database → Webhooks → Create:
- Table `clients`, Event `Insert`
- Type `HTTP Request`, Method `POST`
- URL — production-URL ноды Webhook из n8n

### Резервный путь: из браузера

Если DB Webhook недоступен — задать `VITE_WEBHOOK_URL`, приложение само дёрнет вебхук
после успешного `INSERT`. Тогда в ноде Webhook нужно заполнить
**Options → Allowed Origins (CORS)** доменом с Vercel, иначе браузер заблокирует запрос.
Поля в Telegram-ноде в этом случае без `.record`: `{{ $json.body.name }}`.

## 4. Деплой на Vercel

```bash
git init && git add -A && git commit -m "mini-CRM for lawyer"
gh repo create dostupnoe-pravo-crm --public --source=. --push
```

Vercel → Add New Project → импорт репозитория. Framework определится как Vite автоматически.

**Обязательно:** Settings → Environment Variables → добавить `VITE_SUPABASE_URL`,
`VITE_SUPABASE_ANON_KEY` (и `VITE_WEBHOOK_URL`, если используется резервный путь) →
**Deployments → Redeploy**. Переменные `VITE_*` вшиваются в бандл на этапе сборки,
поэтому добавленные после первого деплоя не подхватятся без пересборки.

---

## Что осталось за рамками прототипа

- Авторизация юриста и разграничение доступа к делам.
- История изменений стадии (сейчас хранится только текущая).
- Поиск и фильтрация — не нужны на объёме одного юриста.
