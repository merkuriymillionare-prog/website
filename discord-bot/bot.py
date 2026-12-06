"""NELACOSTE WORK — Discord-бот-модератор. Настройки берёт с сайта (админка → Discord)."""
import asyncio, os, re, time
from collections import defaultdict, deque
from datetime import timedelta

import aiohttp
import discord
from discord import app_commands
from discord.ext import tasks

try:
    from dotenv import load_dotenv
    load_dotenv()
except Exception:
    pass

TOKEN = os.environ["DISCORD_TOKEN"]
SITE = os.environ.get("SITE_URL", "https://www.nelacostework.me").rstrip("/")
SECRET = os.environ["BOT_SECRET"]

intents = discord.Intents.default()
intents.message_content = True
intents.members = True
bot = discord.Client(intents=intents)
tree = app_commands.CommandTree(bot)

cfgs: dict[str, dict] = {}
spam = defaultdict(lambda: deque(maxlen=40))
http: aiohttp.ClientSession | None = None
events: list[dict] = []

EMOJI_RE = re.compile(r"<a?:\w+:\d+>|[\U0001F300-\U0001FAFF\u2600-\u27BF\U0001F000-\U0001F2FF]")
last_texts = defaultdict(lambda: deque(maxlen=10))
URL_RE = re.compile(r"(?:https?://|www\.)([^\s/<>]+)", re.I)
INVITE_RE = re.compile(r"(?:discord\.gg|discord(?:app)?\.com/invite)/\w+", re.I)


async def api(op: str, body: dict):
    try:
        async with http.post(f"{SITE}/api/discord/{op}", json=body, headers={"Authorization": f"Bearer {SECRET}"}, timeout=aiohttp.ClientTimeout(total=20)) as r:
            if r.status != 200:
                print("API", op, r.status, (await r.text())[:200])
                return None
            return await r.json()
    except Exception as e:
        print("API error", op, e)
        return None


def log_event(guild, kind, user=None, text=""):
    events.append({"guild": str(guild.id), "kind": kind, "user": str(user.id) if user else "", "userName": str(user) if user else "", "text": text[:300]})


async def flush_events():
    global events
    if not events:
        return
    batch, events = events[:50], events[50:]
    if not await api("event", {"events": batch}):
        events = batch + events


async def to_log(guild, text):
    c = cfgs.get(str(guild.id), {})
    ch = guild.get_channel(int(c["logChannel"])) if c.get("logChannel") else None
    if ch:
        try:
            await ch.send(text[:1900], allowed_mentions=discord.AllowedMentions.none())
        except Exception:
            pass


def member_list(g):
    ms = sorted([m for m in g.members if m.joined_at], key=lambda m: m.joined_at, reverse=True)[:300]
    return [{"id": str(m.id), "name": str(m), "joined": int(m.joined_at.timestamp() * 1000),
             "created": int(m.created_at.timestamp() * 1000), "bot": m.bot} for m in ms]


def snapshot():
    return [{
        "categories": [{"id": str(c.id), "name": c.name} for c in g.categories],
        "id": str(g.id), "name": g.name, "members": g.member_count, "memberList": member_list(g),
        "channels": [{"id": str(c.id), "name": c.name} for c in g.text_channels],
        "roles": [{"id": str(r.id), "name": r.name} for r in g.roles if not r.is_default() and not r.managed],
    } for g in bot.guilds]


last_full = 0.0


async def sync():
    """Полный снимок (серверы, каналы, роли, настройки) раз в 2 минуты, между ними — лёгкий опрос очереди команд."""
    global last_full
    full = time.time() - last_full > 120
    r = await api("sync", {"guilds": snapshot()} if full else {"ids": [str(g.id) for g in bot.guilds]})
    if full and r:
        last_full = time.time()
    if not r:
        return
    cfgs.update(r.get("cfg", {}))
    for a in r.get("actions", []):
        try:
            await run_action(a)
        except Exception as e:
            print("action fail", a, e)


async def warn(guild, member, reason):
    r = await api("warn", {"guild": str(guild.id), "user": str(member.id)})
    n = (r or {}).get("count", 1)
    c = cfgs.get(str(guild.id), {})
    limit, mins = c.get("warnLimit", 3), c.get("timeoutMin", 30)
    log_event(guild, "warn", member, f"{reason} ({n}/{limit})")
    await to_log(guild, f"⚠️ {member.mention} — предупреждение {n}/{limit}: {reason}")
    if n >= limit:
        try:
            await member.timeout(timedelta(minutes=mins), reason="Лимит предупреждений")
            await api("warn", {"guild": str(guild.id), "user": str(member.id), "clear": True})
            log_event(guild, "timeout", member, f"{mins} мин за лимит предупреждений")
            await to_log(guild, f"🔇 {member.mention} — тайм-аут {mins} мин (лимит предупреждений)")
        except Exception as e:
            print("timeout fail", e)


async def run_action(a):
    guild = bot.get_guild(int(a["guild"]))
    if not guild:
        return
    k, reason = a["kind"], (a.get("reason") or "Через админку сайта")[:150]
    uid = int(a["user"]) if a.get("user") else None
    if k == "panel":
        ch = guild.get_channel(int(a["channel"]))
        view = discord.ui.View(timeout=None)
        names = []
        for rid in (a.get("roles") or [])[:25]:
            role = guild.get_role(int(rid))
            if role:
                view.add_item(discord.ui.Button(label=role.name[:80], custom_id=f"rr:{role.id}", style=discord.ButtonStyle.secondary))
                names.append(role.name)
        emb = discord.Embed(title=(a.get("reason") or "Выбери роль")[:250], description=(a.get("text") or "Нажми кнопку, чтобы получить роль. Нажми ещё раз, чтобы убрать.")[:2000], color=0x2b2d31)
        await ch.send(embed=emb, view=view)
        view.stop()  # дальше кнопки обрабатывает on_interaction, это переживает перезапуск бота
        log_event(guild, "panel", None, f"#{ch.name}: {', '.join(names)}")
    elif k == "ticket_panel":
        ch = guild.get_channel(int(a["channel"]))
        view = discord.ui.View(timeout=None)
        view.add_item(discord.ui.Button(label="Создать обращение", custom_id="tk:open", style=discord.ButtonStyle.primary, emoji="🎫"))
        emb = discord.Embed(title="Поддержка", description=(a.get("text") or "Нужна помощь? Нажми кнопку, и мы откроем приватный канал.")[:2000], color=0x2b2d31)
        await ch.send(embed=emb, view=view)
        view.stop()
        log_event(guild, "panel", None, f"#{ch.name}: тикеты")
    elif k == "resetwarn" and uid:
        await api("warn", {"guild": str(guild.id), "user": str(uid), "clear": True})
        log_event(guild, "resetwarn", None, f"{uid}: предупреждения сброшены")
    elif k in ("role_add", "role_remove") and uid:
        member = guild.get_member(uid) or await guild.fetch_member(uid)
        role = guild.get_role(int(a["role"]))
        if k == "role_add":
            await member.add_roles(role, reason=reason)
        else:
            await member.remove_roles(role, reason=reason)
        log_event(guild, k, member, f"{role.name} (из админки)")
    elif k in ("slowmode", "lock", "unlock"):
        ch = guild.get_channel(int(a["channel"]))
        if k == "slowmode":
            await ch.edit(slowmode_delay=int(a.get("count") or 0), reason=reason)
            log_event(guild, k, None, f"#{ch.name}: {int(a.get('count') or 0)} сек")
        else:
            ow = ch.overwrites_for(guild.default_role)
            ow.send_messages = False if k == "lock" else None
            await ch.set_permissions(guild.default_role, overwrite=ow, reason=reason)
            log_event(guild, k, None, f"#{ch.name}")
            await to_log(guild, f"{'🔒' if k == 'lock' else '🔓'} #{ch.name} {'закрыт' if k == 'lock' else 'открыт'} (из админки)")
    elif k in ("ban", "kick", "timeout", "untimeout", "warn") and uid:
        member = guild.get_member(uid) or await guild.fetch_member(uid) if k != "ban" else None
        if k == "ban":
            await guild.ban(discord.Object(uid), reason=reason)
        elif k == "kick":
            await guild.kick(member, reason=reason)
        elif k == "timeout":
            await member.timeout(timedelta(minutes=int(a.get("minutes") or 10)), reason=reason)
        elif k == "untimeout":
            await member.timeout(None, reason=reason)
        elif k == "warn":
            await warn(guild, member, reason)
            return
        log_event(guild, k, member, f"{reason} (из админки)")
        await to_log(guild, f"🛡️ {k} <@{uid}> — {reason} (из админки)")
    elif k == "unban" and uid:
        await guild.unban(discord.Object(uid), reason=reason)
        log_event(guild, "unban", None, f"{uid} — {reason}")
        await to_log(guild, f"✅ unban <@{uid}> — {reason}")
    elif k == "purge":
        ch = guild.get_channel(int(a["channel"]))
        n = len(await ch.purge(limit=min(100, int(a.get("count") or 10))))
        log_event(guild, "purge", None, f"#{ch.name}: удалено {n}")
    elif k == "say":
        ch = guild.get_channel(int(a["channel"]))
        await ch.send(a.get("text", "")[:1900], allowed_mentions=discord.AllowedMentions(everyone=False, roles=False))
        log_event(guild, "say", None, f"#{ch.name}")


def check(msg: discord.Message, c: dict):
    """Возвращает (правило, причина) если сообщение нарушает правила."""
    rules = c.get("rules", {})
    text = msg.content or ""

    def applies(r):
        if not r.get("on"):
            return False
        # правило действует везде (all) или только в отмеченных каналах; ветки форума/треды считаем по родителю
        cid = str(getattr(msg.channel, "parent_id", None) or msg.channel.id)
        if not r.get("all", not r.get("channels")) and cid not in r.get("channels", []):
            return False
        mine = {str(x.id) for x in getattr(msg.author, "roles", [])}
        if mine & set(r.get("roles", [])) or mine & set(c.get("exemptRoles", [])):
            return False
        return True

    r = rules.get("invites", {})
    if applies(r) and INVITE_RE.search(text):
        return r, "инвайт на другой сервер"
    r = rules.get("badlinks", {})
    if applies(r):
        bad = [d.lower() for d in r.get("list", [])]
        for host in URL_RE.findall(text):
            h = host.lower()
            if any(h == d or h.endswith("." + d) for d in bad):
                return r, "опасная ссылка"
    r = rules.get("links", {})
    if applies(r):
        allow = [d.lower() for d in r.get("allow", [])]
        for host in URL_RE.findall(text):
            h = host.lower()
            if not any(h == d or h.endswith("." + d) for d in allow):
                return r, "ссылка"
    r = rules.get("images", {})
    if applies(r) and any((a.content_type or "").startswith("image/") for a in msg.attachments):
        return r, "картинка"
    r = rules.get("files", {})
    if applies(r) and msg.attachments:
        return r, "файл"
    r = rules.get("words", {})
    if applies(r):
        low = text.lower()
        for w in r.get("list", []):
            if w and w in low:
                return r, "запрещённое слово"
    r = rules.get("caps", {})
    if applies(r):
        letters = [ch for ch in text if ch.isalpha()]
        if len(letters) >= r.get("minLen", 12) and sum(ch.isupper() for ch in letters) * 100 / len(letters) >= r.get("percent", 70):
            return r, "КАПС"
    r = rules.get("emoji", {})
    if applies(r) and len(EMOJI_RE.findall(text)) > r.get("max", 8):
        return r, "много эмодзи"
    r = rules.get("dupes", {})
    if applies(r) and text.strip():
        q = last_texts[(msg.guild.id, msg.author.id)]
        now = time.time()
        q.append((now, text.strip().lower()))
        same = sum(1 for t, x in q if x == text.strip().lower() and now - t <= 60)
        if same >= r.get("count", 3):
            q.clear()
            return r, "повтор сообщения"
    r = rules.get("mentions", {})
    if applies(r) and len(msg.mentions) + len(msg.role_mentions) > r.get("max", 5):
        return r, "массовые упоминания"
    r = rules.get("spam", {})
    if applies(r):
        q = spam[(msg.guild.id, msg.author.id)]
        now = time.time()
        q.append(now)
        if sum(1 for t in q if now - t <= r.get("seconds", 6)) >= r.get("count", 5):
            q.clear()
            return r, "спам"
    return None


reply_cd: dict = {}


async def auto_reply(msg, c):
    low = (msg.content or "").lower()
    if not low:
        return
    for r in c.get("replies", []):
        if r["trigger"] in low:
            key = (msg.channel.id, r["trigger"])
            if time.time() - reply_cd.get(key, 0) < 10:
                return
            reply_cd[key] = time.time()
            try:
                await msg.reply(r["text"][:1900], mention_author=False, allowed_mentions=discord.AllowedMentions.none())
            except Exception:
                pass
            return


@bot.event
async def on_message_delete(msg: discord.Message):
    if not msg.guild or msg.author.bot or not cfgs.get(str(msg.guild.id), {}).get("logs", {}).get("deletes"):
        return
    await to_log(msg.guild, f"🗑️ Сообщение {msg.author.mention} удалено в {msg.channel.mention}:\n> {(msg.content or '[вложение]')[:300]}")


@bot.event
async def on_message_edit(before: discord.Message, after: discord.Message):
    if not after.guild or after.author.bot or before.content == after.content or not cfgs.get(str(after.guild.id), {}).get("logs", {}).get("edits"):
        return
    await to_log(after.guild, f"✏️ {after.author.mention} изменил сообщение в {after.channel.mention}:\n> было: {before.content[:200]}\n> стало: {after.content[:200]}")


@bot.event
async def on_message(msg: discord.Message):
    if msg.author.bot or not msg.guild or not isinstance(msg.author, discord.Member):
        return
    if msg.author.guild_permissions.manage_messages or msg.author.guild_permissions.administrator:
        return
    c = cfgs.get(str(msg.guild.id))
    if not c:
        return
    hit = check(msg, c)
    if not hit:
        await auto_reply(msg, c)
        return
    rule, why = hit
    try:
        await msg.delete()
    except Exception:
        return
    snippet = (msg.content or "[вложение]").replace("`", "'")[:200]
    log_event(msg.guild, "delete", msg.author, f"{why} в #{msg.channel}: {snippet}")
    await to_log(msg.guild, f"🗑️ {msg.author.mention} в {msg.channel.mention}: {why}\n> {snippet}")
    if rule.get("action") == "warn":
        await warn(msg.guild, msg.author, why)


joins = defaultdict(lambda: deque(maxlen=200))


@bot.event
async def on_member_join(m: discord.Member):
    full = cfgs.get(str(m.guild.id), {})
    # слишком молодой аккаунт
    age = (discord.utils.utcnow() - m.created_at).days
    if full.get("minAgeDays") and age < full["minAgeDays"] and not m.bot:
        try:
            await m.kick(reason=f"Аккаунту {age} дн., нужно {full['minAgeDays']}")
            log_event(m.guild, "kick", m, f"молодой аккаунт ({age} дн.)")
            await to_log(m.guild, f"🚫 {m.mention} кикнут: аккаунту {age} дн.")
            return
        except Exception as e:
            print("age kick fail", e)
    # наплыв новичков (рейд)
    raid = full.get("raid", {})
    if raid.get("on"):
        q = joins[m.guild.id]
        now = time.time()
        q.append((now, m.id))
        recent = [uid for t, uid in q if now - t <= raid.get("seconds", 20)]
        if len(recent) >= raid.get("joins", 8):
            log_event(m.guild, "raid", None, f"{len(recent)} входов за {raid.get('seconds', 20)} сек")
            if len(recent) == raid.get("joins", 8):
                await to_log(m.guild, f"🚨 Возможный рейд: {len(recent)} новых участников за {raid.get('seconds', 20)} сек")
            if raid.get("action") == "kick":
                try:
                    await m.kick(reason="Антирейд")
                    return
                except Exception as e:
                    print("raid kick fail", e)
    if full.get("autoRole"):
        role = m.guild.get_role(int(full["autoRole"]))
        if role:
            try:
                await m.add_roles(role, reason="Авто-роль новичку")
            except Exception as e:
                print("autorole fail", e)
    c = full.get("welcome", {})
    if c.get("on") and c.get("channel"):
        ch = m.guild.get_channel(int(c["channel"]))
        if ch:
            txt = c.get("text", "").replace("{user}", m.mention).replace("{server}", m.guild.name)
            try:
                await ch.send(txt[:1900], allowed_mentions=discord.AllowedMentions(users=[m]))
            except Exception:
                pass
    log_event(m.guild, "join", m, "зашёл на сервер")


@bot.event
async def on_member_remove(m: discord.Member):
    log_event(m.guild, "leave", m, "вышел с сервера")


# --- кнопки: роли и тикеты ---
handled: deque = deque(maxlen=500)
DANGER = ("administrator", "manage_guild", "manage_roles", "manage_channels", "ban_members", "kick_members", "manage_messages", "mention_everyone", "moderate_members")


@bot.event
async def on_interaction(i: discord.Interaction):
    if i.type != discord.InteractionType.component or not i.guild or i.id in handled:
        return
    cid = (i.data or {}).get("custom_id", "")
    if not (cid.startswith("rr:") or cid.startswith("tk:")):
        return
    handled.append(i.id)
    try:
        if cid.startswith("rr:"):
            role = i.guild.get_role(int(cid[3:]))
            if not role or role >= i.guild.me.top_role or any(getattr(role.permissions, p) for p in DANGER):
                return await i.response.send_message("Эту роль выдать кнопкой нельзя.", ephemeral=True)
            if role in i.user.roles:
                await i.user.remove_roles(role, reason="Панель ролей")
                await i.response.send_message(f"Роль **{role.name}** убрана.", ephemeral=True)
            else:
                await i.user.add_roles(role, reason="Панель ролей")
                await i.response.send_message(f"Роль **{role.name}** выдана.", ephemeral=True)
        elif cid == "tk:open":
            c = cfgs.get(str(i.guild.id), {}).get("ticket", {})
            if not c.get("on"):
                return await i.response.send_message("Тикеты выключены.", ephemeral=True)
            for ch in i.guild.text_channels:
                if ch.topic == f"ticket:{i.user.id}":
                    return await i.response.send_message(f"У тебя уже есть обращение: {ch.mention}", ephemeral=True)
            ow = {i.guild.default_role: discord.PermissionOverwrite(view_channel=False),
                  i.user: discord.PermissionOverwrite(view_channel=True, send_messages=True, read_message_history=True, attach_files=True),
                  i.guild.me: discord.PermissionOverwrite(view_channel=True, send_messages=True, manage_channels=True)}
            sup = i.guild.get_role(int(c["role"])) if c.get("role") else None
            if sup:
                ow[sup] = discord.PermissionOverwrite(view_channel=True, send_messages=True, read_message_history=True)
            cat = i.guild.get_channel(int(c["category"])) if c.get("category") else None
            ch = await i.guild.create_text_channel(f"ticket-{i.user.name}"[:90], category=cat, overwrites=ow, topic=f"ticket:{i.user.id}")
            v = discord.ui.View(timeout=None)
            v.add_item(discord.ui.Button(label="Закрыть обращение", custom_id="tk:close", style=discord.ButtonStyle.danger, emoji="🔒"))
            await ch.send(f"{i.user.mention} {sup.mention if sup else ''}\nОпиши проблему, скоро ответим.", view=v, allowed_mentions=discord.AllowedMentions(users=True, roles=True))
            v.stop()
            log_event(i.guild, "ticket", i.user, f"открыт #{ch.name}")
            await i.response.send_message(f"Обращение создано: {ch.mention}", ephemeral=True)
        elif cid == "tk:close":
            ch = i.channel
            owner_ok = (ch.topic or "") == f"ticket:{i.user.id}"
            if not (owner_ok or i.user.guild_permissions.manage_channels):
                return await i.response.send_message("Закрыть может автор обращения или модератор.", ephemeral=True)
            await i.response.send_message("Обращение закрыто, канал удалится через 5 секунд.")
            log_event(i.guild, "ticket", i.user, f"закрыт #{ch.name}")
            await to_log(i.guild, f"🎫 {i.user.mention} закрыл #{ch.name}")
            await asyncio.sleep(5)
            await ch.delete(reason="Тикет закрыт")
    except Exception as e:
        print("interaction fail", cid, e)
        try:
            if not i.response.is_done():
                await i.response.send_message("Не получилось: у бота не хватает прав.", ephemeral=True)
        except Exception:
            pass


# --- слэш-команды для модераторов прямо в Discord ---
def mod_only():
    return app_commands.default_permissions(moderate_members=True)


@tree.command(name="warn", description="Выдать предупреждение")
@mod_only()
async def c_warn(i: discord.Interaction, user: discord.Member, reason: str = "Нарушение правил"):
    await i.response.send_message(f"Предупреждение выдано {user.mention}", ephemeral=True)
    await warn(i.guild, user, reason)


@tree.command(name="timeout", description="Тайм-аут в минутах")
@mod_only()
async def c_to(i: discord.Interaction, user: discord.Member, minutes: app_commands.Range[int, 1, 40320] = 10, reason: str = "Нарушение правил"):
    await user.timeout(timedelta(minutes=minutes), reason=reason)
    log_event(i.guild, "timeout", user, f"{minutes} мин: {reason} ({i.user})")
    await i.response.send_message(f"{user.mention} в тайм-ауте на {minutes} мин", ephemeral=True)


@tree.command(name="kick", description="Кикнуть")
@app_commands.default_permissions(kick_members=True)
async def c_kick(i: discord.Interaction, user: discord.Member, reason: str = "Нарушение правил"):
    await user.kick(reason=reason)
    log_event(i.guild, "kick", user, f"{reason} ({i.user})")
    await i.response.send_message(f"{user} кикнут", ephemeral=True)


@tree.command(name="ban", description="Забанить")
@app_commands.default_permissions(ban_members=True)
async def c_ban(i: discord.Interaction, user: discord.Member, reason: str = "Нарушение правил"):
    await user.ban(reason=reason)
    log_event(i.guild, "ban", user, f"{reason} ({i.user})")
    await i.response.send_message(f"{user} забанен", ephemeral=True)


@tree.command(name="purge", description="Удалить последние сообщения")
@app_commands.default_permissions(manage_messages=True)
async def c_purge(i: discord.Interaction, count: app_commands.Range[int, 1, 100] = 10):
    await i.response.defer(ephemeral=True)
    n = len(await i.channel.purge(limit=count))
    log_event(i.guild, "purge", None, f"#{i.channel}: {n} ({i.user})")
    await i.followup.send(f"Удалено: {n}", ephemeral=True)


@tasks.loop(seconds=15)
async def loop():
    await sync()
    await flush_events()


@bot.event
async def on_ready():
    global http
    print("Бот запущен как", bot.user)
    if http is None:
        http = aiohttp.ClientSession()
    await tree.sync()
    if not loop.is_running():
        loop.start()


bot.run(TOKEN)
