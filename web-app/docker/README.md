# CTL Model Checker — запуск через Docker

Нужен запущенный Docker в режиме Linux-контейнеров. В Linux при необходимости добавьте `sudo` перед командами `docker`.

## Загрузка образа

Загрузите образ для x86-64 из [последнего релиза](https://github.com/MikelazDotPy/ctl-model-checking/releases/latest) напрямую в Docker.

**Linux и macOS**

```bash
curl -fsSL https://github.com/MikelazDotPy/ctl-model-checking/releases/latest/download/ctl-model-checker-linux-amd64.tar.gz | docker image load
```

**Windows (`cmd.exe`)**

```bat
curl.exe -fsSL https://github.com/MikelazDotPy/ctl-model-checking/releases/latest/download/ctl-model-checker-linux-amd64.tar.gz | docker image load
```

## Первый запуск

```bash
docker run -d --name ctl-model-checker -p 127.0.0.1:8765:8765 ctl-model-checker:latest
```

Откройте [http://127.0.0.1:8765/](http://127.0.0.1:8765/). Если порт занят, замените `-p 127.0.0.1:8765:8765` на `-p 127.0.0.1:8766:8765` и откройте [http://127.0.0.1:8766/](http://127.0.0.1:8766/). Если первая попытка уже создала контейнер, используйте шаги из раздела «Смена порта».

## Остановка

```bash
docker stop ctl-model-checker
```

## Повторный запуск

```bash
docker start ctl-model-checker
```

## Смена порта

Остановите контейнер, если он запущен. Затем пересоздайте его с нужным портом, например `8766`.

```bash
docker rm ctl-model-checker
docker run -d --name ctl-model-checker -p 127.0.0.1:8766:8765 ctl-model-checker:latest
```

## Удаление образа

Если контейнер ещё существует, остановите его и выполните `docker rm ctl-model-checker`. Затем удалите образ.

```bash
docker image rm ctl-model-checker:latest
```
