#!/usr/bin/env python3
"""Почасовые отчёты @Restoranmarfabot в чат, куда бота добавили.

Запуск на компьютере, который не выключают в часы работы ресторана:
  TELEGRAM_BOT_TOKEN=токен python3 bot/marfa_bot.py

Токен берёт владелец бота в @BotFather командой /token.
В чат бота пишут /start. С 12:00 до 00:00 по Москве, в начале часа,
он присылает сводку за предыдущий час.

Выручку бот сам не видит. Если рядом лежит bot/hour.json с цифрами
ровно за этот час, он подставит их. Иначе напишет, что касса молчит.
Файл не коммитить. Пример:
  {"date": "2026-12-20", "hour": 19, "revenue": 12500, "checks": 8, "guests": 14}
"""

import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
STATE = Path(os.environ.get("MARFA_STATE_DIR", ROOT))
API = "https://api.telegram.org/bot{token}/{method}"
MSK = ZoneInfo("Europe/Moscow")
# Отчёт за предыдущий час: в 12:00 за 11:00–12:00, в полночь за 23:00–00:00.
REPORT_HOURS = {0, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23}


def load_token():
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    env = ROOT / ".env"
    if not token and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("TELEGRAM_BOT_TOKEN="):
                token = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not token or ":" not in token:
        raise SystemExit("Нет токена. Положите его в bot/.env строкой TELEGRAM_BOT_TOKEN=...")
    return token


def call(token, method, payload=None, timeout=40):
    data = None if payload is None else json.dumps(payload).encode()
    req = urllib.request.Request(
        API.format(token=token, method=method),
        data=data,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            body = json.loads(res.read().decode())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")
        raise RuntimeError(f"{method} {exc.code}: {detail}") from exc
    if not body.get("ok"):
        raise RuntimeError(f"{method}: {body}")
    return body["result"]


def load_json(path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def money(value):
    return f"{int(value):,}".replace(",", " ") + " ₽"


def report_text(now):
    end = now.replace(minute=0, second=0, microsecond=0)
    start_hour = 23 if end.hour == 0 else end.hour - 1
    day = end.strftime("%d.%m.%Y")
    hour_file = load_json(ROOT / "hour.json", {})
    same_hour = (
        str(hour_file.get("date")) == end.strftime("%Y-%m-%d")
        and int(hour_file.get("hour", -1)) == start_hour
    )
    if same_hour and hour_file.get("revenue") is not None:
        revenue = money(hour_file["revenue"])
        checks = str(hour_file.get("checks", "—"))
        guests = str(hour_file.get("guests", "—"))
    else:
        revenue = "нет цифр за этот час"
        checks = "—"
        guests = "—"
    return (
        f"Марфа · {start_hour:02d}:00–{end.hour:02d}:00\n"
        f"{day}, Москва\n\n"
        f"Выручка: {revenue}\n"
        f"Чеков: {checks}\n"
        f"Гостей: {guests}"
    )


def send(token, chat_id, text):
    call(token, "sendMessage", {"chat_id": chat_id, "text": text})


def register(chats, chat_id):
    key = str(chat_id)
    if key not in chats:
        chats[key] = {"since": datetime.now(MSK).isoformat(timespec="minutes")}
        save_json(STATE / "chats.json", chats)


def handle(token, update, chats):
    message = update.get("message") or update.get("channel_post") or {}
    member = update.get("my_chat_member")
    if member:
        status = member.get("new_chat_member", {}).get("status")
        chat_id = member["chat"]["id"]
        if status in ("member", "administrator"):
            register(chats, chat_id)
            send(token, chat_id, "Бот в чате. Отчёт приходит в начале каждого часа с 12:00 до 00:00 по Москве. /report — прислать сейчас.")
        elif status in ("left", "kicked"):
            chats.pop(str(chat_id), None)
            save_json(STATE / "chats.json", chats)
        return

    chat = message.get("chat") or {}
    chat_id = chat.get("id")
    text = (message.get("text") or "").strip()
    command = text.split()[0].split("@")[0].lower() if text.startswith("/") else ""
    if command in ("/start", "/report", "/now") and chat_id is not None:
        register(chats, chat_id)
        if command == "/start":
            send(token, chat_id, "Этот чат будет получать почасовой отчёт «Марфы». /report — сводка сразу, /stop — больше не писать сюда.")
        else:
            send(token, chat_id, report_text(datetime.now(MSK)))
    elif command == "/stop" and chat_id is not None:
        chats.pop(str(chat_id), None)
        save_json(STATE / "chats.json", chats)
        send(token, chat_id, "В этот чат отчёты больше не присылаю.")


def due(state, now):
    if now.hour not in REPORT_HOURS:
        return False
    stamp = now.strftime("%Y-%m-%d-%H")
    return state.get("sent") != stamp


def deliver(token, chats, state, now, force):
    if not chats:
        print("Чатов пока нет: добавьте бота в чат и напишите /start.", flush=True)
        return
    if not force and not due(state, now):
        if now.hour not in REPORT_HOURS:
            print("Сейчас не время отчёта.", flush=True)
        else:
            print("В этот час отчёт уже уходил.", flush=True)
        return
    text = report_text(now)
    for chat_id in list(chats):
        try:
            send(token, chat_id, text)
        except RuntimeError as exc:
            print(chat_id, exc, flush=True)
    state["sent"] = now.strftime("%Y-%m-%d-%H")
    save_json(STATE / "state.json", state)


def remember_chat():
    extra = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not extra:
        return
    chats = load_json(STATE / "chats.json", {})
    register(chats, extra)


def take_updates(token, state, chats, timeout):
    offset = int(state.get("offset") or 0)
    updates = call(token, "getUpdates", {"offset": offset, "timeout": timeout}, timeout=timeout + 15)
    for update in updates:
        state["offset"] = update["update_id"] + 1
        try:
            handle(token, update, chats)
        except RuntimeError as exc:
            print(exc, flush=True)
    if updates:
        save_json(STATE / "state.json", state)
    return chats


def main():
    import sys
    once = "--once" in sys.argv
    force = "--now" in sys.argv or os.environ.get("MARFA_FORCE") == "1"
    try:
        token = load_token()
    except SystemExit:
        if once:
            print("Секрет TELEGRAM_BOT_TOKEN ещё не задан.", flush=True)
            return
        raise
    me = call(token, "getMe")
    remember_chat()
    chats = load_json(STATE / "chats.json", {})
    state = load_json(STATE / "state.json", {})
    print(f"На связи @{me.get('username')}. Чатов: {len(chats)}.", flush=True)
    if once:
        chats = take_updates(token, state, chats, 0)
        deliver(token, chats, state, datetime.now(MSK), force)
        return
    while True:
        now = datetime.now(MSK)
        if chats and due(state, now):
            deliver(token, chats, state, now, True)
        try:
            chats = take_updates(token, state, chats, 25)
        except RuntimeError as exc:
            print(exc, flush=True)
            time.sleep(5)


if __name__ == "__main__":
    main()

