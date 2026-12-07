#!/usr/bin/env python3
"""Массовый импорт модов с компьютера на сайт NELACOSTE WORK.

Ожидаемая структура (как у тебя):
    weapons dd/
        1/   (картинка 1.png, desert_eagle.dff, desert_eagle.txd [, архив .7z/.zip])
        2/
        ...
        315/
Для каждой папки скрипт:
  1) берёт картинку (N.png, иначе первую картинку в папке) и сжимает её в WebP;
  2) берёт архив (.7z/.zip/.rar в папке или рядом в корне с номером N), а если архива нет, упаковывает .dff/.txd/.col в zip;
  3) создаёт мод «Desert Eagle #N» в нужной категории, с картинкой и файлом для скачивания.
Повторный запуск безопасен: готовые папки пропускаются (import_state.json), на сайте дубликаты не создаются.

Запуск:
    pip install pillow
    python import_mods.py --root "C:/путь/nelacoste сборки на заказ/weapons dd" --site https://www.nelacostework.me --key ТВОЙ_MODS_IMPORT_KEY --cat deagle --name "Desert Eagle"
Сначала проверь без загрузки:  добавь --dry
"""
import argparse, io, json, os, re, sys, tempfile, time, urllib.parse, urllib.request, urllib.error, zipfile

CHUNK = 512 * 1024
ARCH = (".7z", ".zip", ".rar")
IMG = (".png", ".jpg", ".jpeg", ".webp")
MODEL = (".dff", ".txd", ".col", ".ifp")


def req(site, key, op, data=b"", headers=None, js=None, query=None):
    h = {"Authorization": f"Bearer {key}", "x-op": op, "User-Agent": "nw-import/1", "Content-Type": "application/octet-stream"}
    if js is not None:
        data = json.dumps(js).encode()
        h["Content-Type"] = "application/json"
    h.update(headers or {})
    url = site + "/api/import/mods" + ("?" + urllib.parse.urlencode(query) if query else "")
    r = urllib.request.Request(url, data=data, headers=h, method="POST")
    for attempt in range(4):
        try:
            with urllib.request.urlopen(r, timeout=60) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "ignore")
            if e.code in (429, 500, 502, 503, 504) and attempt < 3:
                time.sleep(2 * (attempt + 1)); continue
            raise SystemExit(f"Сайт ответил {e.code} на операцию «{op}»: {body[:200]}")
        except urllib.error.URLError as e:
            if attempt < 3:
                time.sleep(2 * (attempt + 1)); continue
            raise SystemExit(f"Нет связи с сайтом: {e}")


def pick_image(folder, n):
    files = sorted(os.listdir(folder))
    for f in files:
        if f.lower() in (f"{n}.png", f"{n}.jpg", f"{n}.webp"):
            return os.path.join(folder, f)
    for f in files:
        if f.lower().endswith(IMG):
            return os.path.join(folder, f)
    return None


def pick_archive(root, folder, n):
    for f in sorted(os.listdir(folder)):
        if f.lower().endswith(ARCH):
            return os.path.join(folder, f), False
    for f in sorted(os.listdir(root)):
        stem, ext = os.path.splitext(f)
        if ext.lower() in ARCH and re.fullmatch(rf"(?:\D*)0*{n}(?:\D*)", stem) and re.search(rf"(?<!\d)0*{n}(?!\d)", stem):
            return os.path.join(root, f), False
    models = [f for f in sorted(os.listdir(folder)) if f.lower().endswith(MODEL)]
    if not models:
        return None, False
    tmp = os.path.join(tempfile.gettempdir(), f"nw_mod_{n}.zip")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
        for f in models:
            z.write(os.path.join(folder, f), f)
    return tmp, True


def image_bytes(path):
    raw = open(path, "rb").read()
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(raw)).convert("RGBA")
        im.thumbnail((1000, 1000))
        for q in (88, 78, 68, 55):
            out = io.BytesIO(); im.save(out, "WEBP", quality=q)
            if out.tell() <= 650 * 1024:
                return out.getvalue()
    except ImportError:
        pass
    if len(raw) > 700 * 1024:
        raise SystemExit("Картинка больше 700 КБ. Установи Pillow: pip install pillow")
    return raw


YD = "https://cloud-api.yandex.net/v1/disk"


def yd(token, method, url, data=None, ok=(200, 201, 202, 204, 409)):
    r = urllib.request.Request(url, data=data, method=method, headers={"Authorization": "OAuth " + token})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(r, timeout=300) as resp:
                b = resp.read()
                return resp.status, (json.loads(b) if b[:1] == b"{" else {})
        except urllib.error.HTTPError as e:
            if e.code in ok:
                return e.code, {}
            if e.code in (429, 500, 502, 503) and attempt < 3:
                time.sleep(3 * (attempt + 1)); continue
            raise SystemExit(f"Яндекс Диск ответил {e.code}: {e.read().decode('utf-8','ignore')[:200]}")
        except urllib.error.URLError as e:
            if attempt < 3:
                time.sleep(3 * (attempt + 1)); continue
            raise SystemExit(f"Нет связи с Яндекс Диском: {e}")


def upload_yandex(token, folder, path, name):
    """Загружает файл на Яндекс Диск, открывает публичную ссылку и возвращает её."""
    q = lambda p: urllib.parse.quote(p, safe="")
    parts, cur = folder.strip("/").split("/"), "disk:"
    for part in parts:
        cur += "/" + part
        yd(token, "PUT", f"{YD}/resources?path={q(cur)}")
    remote = f"{cur}/{name}"
    _, j = yd(token, "GET", f"{YD}/resources/upload?path={q(remote)}&overwrite=true")
    href = j.get("href")
    if not href:
        raise SystemExit("Яндекс Диск не выдал адрес загрузки (проверь токен и права).")
    with open(path, "rb") as f:
        r = urllib.request.Request(href, data=f.read(), method="PUT")
        urllib.request.urlopen(r, timeout=600).read()
    yd(token, "PUT", f"{YD}/resources/publish?path={q(remote)}")
    _, j = yd(token, "GET", f"{YD}/resources?path={q(remote)}&fields=public_url")
    if not j.get("public_url"):
        raise SystemExit("Не удалось получить публичную ссылку.")
    return j["public_url"]


def upload_file(site, key, path, name):
    size = os.path.getsize(path)
    total = max(1, (size + CHUNK - 1) // CHUNK)
    fid = ""
    with open(path, "rb") as f:
        for i in range(total):
            r = req(site, key, "chunk", f.read(CHUNK), query={"idx": i, "total": total, "size": size, "id": fid or "0", "name": name})
            fid = r["id"]
    return r["path"]


def main():
    ap = argparse.ArgumentParser(description="Импорт модов на сайт")
    ap.add_argument("--root", required=True, help="папка, где лежат подпапки 1..N")
    ap.add_argument("--site", required=True, help="адрес сайта, например https://www.nelacostework.me")
    ap.add_argument("--key", default=os.environ.get("MODS_IMPORT_KEY", ""), help="ключ MODS_IMPORT_KEY с Vercel")
    ap.add_argument("--cat", default="deagle", help="категория: deagle, m4, akm, shotgun, gunpack, snd_deagle ...")
    ap.add_argument("--name", default="Desert Eagle", help="название, получится «Desert Eagle #N»")
    ap.add_argument("--author", default="NELACOSTE")
    ap.add_argument("--desc", default="Модель {name} №{n} для RADMIR CRMP. В архиве файлы модели (dff и txd). Установка: замени файлы оружия в папке игры, подробности в разделе «Установка».")
    ap.add_argument("--from", dest="start", type=int, default=1)
    ap.add_argument("--to", dest="end", type=int, default=10**6)
    ap.add_argument("--hidden", action="store_true", help="не показывать на сайте (потом включишь в админке)")
    ap.add_argument("--force", action="store_true", help="загрузить заново даже готовые")
    ap.add_argument("--yadisk", default=os.environ.get("YADISK_TOKEN", ""), help="OAuth-токен Яндекс Диска: архивы пойдут туда, на сайт только картинки и ссылки")
    ap.add_argument("--ydir", default="nelacoste-mods", help="папка на Яндекс Диске")
    ap.add_argument("--remove", action="store_true", help="УДАЛИТЬ с сайта ранее загруженные моды из диапазона --from/--to (освободить место)")
    ap.add_argument("--dry", action="store_true", help="только показать, что будет загружено")
    a = ap.parse_args()
    site = a.site.rstrip("/")
    if not a.dry and len(a.key) < 16:
        sys.exit("Нужен ключ: --key (тот же, что MODS_IMPORT_KEY на Vercel, минимум 16 символов).")

    root = os.path.abspath(a.root)
    nums = sorted(int(d) for d in os.listdir(root) if d.isdigit() and os.path.isdir(os.path.join(root, d)) and a.start <= int(d) <= a.end)
    if not nums:
        sys.exit("Не нашёл папки с номерами в " + root)
    state_path = os.path.join(root, "import_state.json")
    if a.remove:
        keys = [f"{a.cat}-{n}" for n in nums]
        st = json.load(open(state_path, encoding="utf-8")) if os.path.exists(state_path) else {}
        removed = 0
        for i in range(0, len(keys), 20):
            removed += req(site, a.key, "remove", js={"keys": keys[i:i + 20]})["removed"]
        for k in keys:
            st.pop(k, None)
        json.dump(st, open(state_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(f"Удалено с сайта: {removed}")
        return
    state = json.load(open(state_path, encoding="utf-8")) if os.path.exists(state_path) else {}
    plan, total_bytes = [], 0
    for n in nums:
        folder = os.path.join(root, str(n))
        img = pick_image(folder, n)
        arch, built = pick_archive(root, folder, n)
        key = f"{a.cat}-{n}"
        if not arch:
            print(f"[{n}] нет файлов модели и архива, пропускаю"); continue
        size = os.path.getsize(arch)
        if size > 25 * 1024 * 1024 and not a.yadisk:
            print(f"[{n}] архив {size/1048576:.1f} МБ больше 25 МБ, пропускаю (загрузи его на диск и вставь ссылку вручную)"); continue
        if key in state and not a.force:
            continue
        plan.append((n, key, img, arch, built, size)); total_bytes += size
    print(f"К загрузке: {len(plan)} из {len(nums)} (остальные уже готовы или пропущены). Файлы: {total_bytes/1048576:.1f} МБ.")
    if a.yadisk:
        print("Архивы пойдут на Яндекс Диск, на сайт — только картинки и ссылки (база почти не растёт).")
    else:
        print("ВАЖНО: файлы хранятся в базе Upstash Redis (бесплатный тариф — 256 МБ на всё). Если суммарный размер большой, загружай по частям (--from/--to) или выложи архивы на облако.")
    if a.dry:
        for n, key, img, arch, built, size in plan[:8]:
            print(f"  #{n}: картинка={os.path.basename(img) if img else '—'}, файл={'(соберу zip) ' if built else ''}{os.path.basename(arch)} {size/1024:.0f} КБ")
        return
    if total_bytes > 120 * 1024 * 1024 and not a.yadisk and input("Больше 120 МБ. Продолжить? (y/N) ").lower() != "y":
        return
    done = 0
    for n, key, img, arch, built, size in plan:
        try:
            images = []
            if img:
                images.append(req(site, a.key, "image", image_bytes(img))["path"])
            ext = os.path.splitext(arch)[1].lower() or ".zip"
            fname = f"{a.name.replace(' ', '_')}_{n}{ext}"
            if a.yadisk:
                link = upload_yandex(a.yadisk, f"{a.ydir}/{a.cat}", arch, fname)
            else:
                link = upload_file(site, a.key, arch, fname)
            r = req(site, a.key, "mod", js={"key": key, "title": f"{a.name} #{n}", "cat": a.cat, "author": a.author, "desc": a.desc.format(name=a.name, n=n), "images": images, "link": link, "shown": not a.hidden})
            state[key] = r["id"]
            json.dump(state, open(state_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            done += 1
            print(f"[{n}] ok → /mods/{r['id']}{' (обновлён)' if r.get('updated') else ''}")
        except SystemExit as e:
            print(f"[{n}] ошибка: {e}"); break
        finally:
            if built and os.path.exists(arch):
                os.remove(arch)
    req(site, a.key, "done", headers={"x-count": str(done)})
    print(f"Готово: загружено {done}. Открой {site}/mods")


if __name__ == "__main__":
    main()
