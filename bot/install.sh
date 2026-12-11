#!/usr/bin/env bash
# Установка / обновление WhatsApp-бота Vanguard на сервере (Ubuntu).
# Запуск:  curl -fsSL https://raw.githubusercontent.com/Yelzhas2003/vanguard/main/bot/install.sh | bash
set -e
echo "== Vanguard-бот: установка =="
sudo apt-get update -y >/dev/null
sudo apt-get install -y git curl >/dev/null
# память: на бесплатном сервере 1 ГБ — добавим файл подкачки
if [ "$(swapon --show | wc -l)" -eq 0 ]; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi
# Node.js 22
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
  sudo apt-get install -y nodejs >/dev/null
fi
DIR="$HOME/vanguard"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only; else git clone https://github.com/Yelzhas2003/Vanguard.git "$DIR"; fi
cd "$DIR/bot"
npm install --omit=dev --no-audit --no-fund
if [ ! -f .env ]; then
  echo
  echo "Логин и пароль бота — аккаунт, который вы создали в Supabase (например: bot)."
  read -r -p "Логин бота: " L </dev/tty
  read -r -s -p "Пароль бота: " P </dev/tty; echo
  printf 'BOT_LOGIN=%s\nBOT_PASSWORD=%s\nTZ=Asia/Almaty\n' "$L" "$P" > .env
  chmod 600 .env
fi
# ключ ИИ для /новый и /вопрос (необязательно; без него бот работает, но без ИИ)
if ! grep -q '^ANTHROPIC_API_KEY=' .env; then
  echo
  echo "Ключ ИИ (Anthropic) для команд /новый и /вопрос. Можно пропустить — нажмите Enter."
  read -r -s -p "Ключ ИИ: " K </dev/tty; echo
  if [ -n "$K" ]; then printf 'ANTHROPIC_API_KEY=%s\n' "$K" >> .env; chmod 600 .env; echo "Ключ сохранён только на этом сервере."; fi
fi
sudo tee /etc/systemd/system/vanguard-bot.service >/dev/null <<UNIT
[Unit]
Description=Vanguard WhatsApp bot
After=network-online.target
Wants=network-online.target

[Service]
WorkingDirectory=$DIR/bot
EnvironmentFile=$DIR/bot/.env
ExecStart=$(command -v node) bot.js
Restart=always
RestartSec=5
User=$USER

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable vanguard-bot >/dev/null 2>&1
sudo systemctl restart vanguard-bot
sleep 4
echo
echo "== Готово =="
echo "Откройте сайт → Настройки → WhatsApp-бот и отсканируйте QR телефоном бота."
echo "Журнал бота:  journalctl -u vanguard-bot -f"
