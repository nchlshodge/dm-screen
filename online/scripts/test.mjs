// End-to-end check against a running `wrangler dev` (default http://localhost:8799).
// Node 22+ has fetch and WebSocket built in.
const B = process.env.BASE || "http://localhost:8799";
const WS = B.replace(/^http/, "ws");
let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const J = async (u, o = {}) => { const r = await fetch(B + u, o); return { r, j: await r.json().catch(() => ({})) }; };
const post = (u, b, h = {}) => J(u, { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify(b) });
const sock = (path, proto) => new Promise((res, rej) => {
  const ws = new WebSocket(WS + path, [proto]); const got = [];
  ws.onmessage = (e) => { if (e.data !== "pong") got.push(JSON.parse(e.data)); };
  ws.onopen = () => res({ ws, got }); ws.onerror = () => rej(new Error("ws failed"));
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const { j: s } = await post("/api/create", { title: "  Friday   Night Quest " });
ok(s.title === "Friday Night Quest", "title cleaned on create");
ok(/^[A-Z]+-\d\d$/.test(s.code) && s.key, "create gives code " + s.code);
const P = "/s/" + s.code, K = { "X-DM-Key": s.key };

ok((await J("/s/NOPE-00/api/state")).r.status === 404, "unknown code refused");
ok((await J(P + "/api/state")).r.status === 403, "state without DM key refused");
ok((await J(P + "/api/state", { headers: { "X-DM-Key": "wrong" } })).r.status === 403, "state with wrong key refused");
const st = (await J(P + "/api/state", { headers: K })).j;
ok(Object.keys(st.docs).filter((p) => p.startsWith("monsters/")).length >= 20, "seed monsters loaded");

const dm = await sock(P + "/ws", "dm." + s.key);
ok(true, "DM socket open");
await post(P + "/api/set", { path: "heroes/h1", data: { name: "Thorn", hp: 20, hpMax: 20, cls: "Fighter" } }, K);
const { r: jr, j: pj } = await post(P + "/api/join", { name: "Sam" });
ok(jr.status === 200 && pj.token, "player joins");
const pl = await sock(P + "/ws", "p." + pj.token);
await wait(300);
const hello = pl.got.find((m) => m.type === "hello");
ok(hello && hello.heroes.some((h) => h.id === "h1"), "player hello lists hero");
await post(P + "/api/pchar", { token: pj.token, char: "h1" });
await post(P + "/api/set", { path: "heroes/h1", data: { name: "Thorn", hp: 11, hpMax: 20 } }, K);
await wait(300);
ok(pl.got.some((m) => m.type === "hero" && m.hero && m.hero.hp === 11), "live HP reaches player");
await post(P + "/api/psay", { token: pj.token, text: "hi dm" });
await post(P + "/api/proll", { token: pj.token, roll: { expr: "1d20", total: 17, nat: 17 } });
await wait(300);
ok(dm.got.some((m) => m.type === "chat" && m.msg.text === "hi dm"), "chat reaches DM");
ok(dm.got.some((m) => m.type === "proll" && m.roll.total === 17 && m.roll.who === "Thorn"), "roll reaches DM");
// avatars: a player can set their own hero's look, and only a valid 12-digit code is accepted
ok((await post(P + "/api/pavatar", { token: pj.token, avatar: "230112340517" })).r.status === 200, "player saves avatar");
await wait(300);
ok(dm.got.some((m) => m.type === "doc" && m.path === "heroes/h1" && m.data.avatar === "230112340517" && m.data.name === "Thorn"), "avatar reaches DM with the hero");
ok(pl.got.some((m) => m.type === "hero" && m.hero && m.hero.avatar === "230112340517"), "avatar reaches the player");
for (const bad of ["", "12", "23011234051", "2301123405170", "23011234051x", "888888888888", "<svg onload=1>"]) {
  ok((await post(P + "/api/pavatar", { token: pj.token, avatar: bad })).r.status === 400, "bad avatar refused: " + JSON.stringify(bad));
}
ok((await post(P + "/api/pavatar", { token: "nope", avatar: "230112340517" })).r.status === 401, "avatar needs a real player");
await post(P + "/api/tell", { to: pj.pid, text: "secret" }, K);
const { j: p2 } = await post(P + "/api/join", { name: "Ann" });
const pl2 = await sock(P + "/ws", "p." + p2.token);
ok((await post(P + "/api/pavatar", { token: p2.token, avatar: "230112340517" })).r.status === 400, "avatar needs a chosen character");
await post(P + "/api/tell", { to: pj.pid, text: "only sam" }, K);
await wait(300);
ok(pl.got.some((m) => m.type === "msg" && m.msg.text === "only sam"), "private message reaches its player");
ok(!pl2.got.some((m) => m.type === "msg" && m.msg.text === "only sam"), "private message hidden from others");
await post(P + "/api/emit", { topic: "ping", data: { x: 1 }, tab: "t" }, K);
await wait(200);
ok(dm.got.some((m) => m.type === "room" && m.topic === "ping"), "room emit relayed");
ok((await post(P + "/api/set", { path: "x/y", data: 1 })).r.status === 403, "player cannot write docs");
const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
const up = await J(P + "/api/upload", { method: "POST", headers: { ...K, "Content-Type": "image/png" }, body: png });
ok(up.r.status === 200 && up.j.id, "upload picture");
const img = await fetch(B + P + "/_blob/" + up.j.id);
ok(img.status === 200 && img.headers.get("content-type") === "image/png", "picture served from R2");
ok((await J(P + "/api/upload", { method: "POST", headers: { ...K, "Content-Type": "text/html" }, body: "<script>" })).r.status === 415, "non-image upload refused");
await post(P + "/api/kick", { pid: p2.pid }, K);
await wait(300);
ok((await J(P + "/api/pcheck?token=" + p2.token)).r.status === 401, "kicked player's token dead");
ok((await J(P + "/api/info")).j.title === "Friday Night Quest", "title visible before joining");
await post(P + "/api/title", { title: "Dragon Keep" }, K);
await wait(300);
ok(pl.got.some((m) => m.type === "title" && m.title === "Dragon Keep"), "title change reaches players");
ok((await post(P + "/api/title", { title: "x" })).r.status === 403, "players cannot rename");
// ---- table link (view only)
const tk = (await J(P + "/api/tablekey", { headers: K })).j.key;
ok(tk && tk !== s.key, "DM gets a separate table key");
ok((await J(P + "/api/tablekey")).r.status === 403, "table key hidden from non-DM");
ok((await J(P + "/api/tstate", { headers: { "X-Table-Key": s.key } })).r.status === 403, "DM key is not a table key");
await post(P + "/api/set", { path: "handouts/h1", data: { title: "Map note", text: "visible" } }, K);
await post(P + "/api/set", { path: "handouts/h2", data: { title: "Spoiler", text: "secret" } }, K);
await post(P + "/api/set", { path: "dice/log", data: { rolls: [{ id: "a", total: 5 }, { id: "b", total: 20, secret: true }] } }, K);
await post(P + "/api/set", { path: "map/current", data: { cols: 10, rows: 10, handout: "h1" } }, K);
await post(P + "/api/set", { path: "traps/m1", data: { t1: { id: "t1", c: 1, r: 1, name: "Pit", effect: "SECRET-TRAP-TEXT", shown: false } } }, K);
const ts = (await J(P + "/api/tstate", { headers: { "X-Table-Key": tk } })).j;
ok(ts.docs["map/current"] && ts.docs["heroes/h1"], "table state has map and party");
ok(!Object.keys(ts.docs).some((p) => p.startsWith("monsters/") || p.startsWith("tables/")), "table state hides monsters and tables");
ok(!Object.keys(ts.docs).some((p) => p.startsWith("traps/")) && !JSON.stringify(ts.docs).includes("SECRET-TRAP-TEXT"), "table state hides trap notes");
ok(ts.docs["handouts/h1"] && !ts.docs["handouts/h2"], "table state has only the handout on screen");
ok(ts.docs["dice/log"].rolls.length === 1, "table state hides secret rolls");
const tv = await sock(P + "/ws", "tv." + tk); await wait(300);
ok(tv.got[0]?.type === "sync" && !tv.got[0].players, "table socket gets a filtered sync");
await post(P + "/api/set", { path: "monsters/zz", data: { name: "Secret" } }, K);
await post(P + "/api/set", { path: "traps/m1", data: { t1: { id: "t1", c: 1, r: 1, name: "Pit", effect: "SECRET-TRAP-TEXT 2", shown: false } } }, K);
await post(P + "/api/set", { path: "map/current", data: { cols: 10, rows: 10, handout: "h2" } }, K);
await post(P + "/api/emit", { topic: "roll", data: { total: 1, secret: true } }, K);
await post(P + "/api/emit", { topic: "ping", data: { x: 2, y: 2 } }, K);
await post(P + "/api/tell", { to: "all", text: "chat stays private" }, K);
await wait(300);
ok(!tv.got.some((m) => m.path === "monsters/zz"), "table socket never gets monsters");
ok(!JSON.stringify(tv.got).includes("SECRET-TRAP-TEXT"), "table socket never gets trap notes");
ok(tv.got.some((m) => m.path === "handouts/h2"), "table socket gets a handout once shown");
ok(!tv.got.some((m) => m.topic === "roll"), "table socket never gets secret rolls");
ok(tv.got.some((m) => m.topic === "ping"), "table socket gets pings");
ok(!tv.got.some((m) => m.type === "chat" || m.type === "players"), "table socket never gets chat or players");
ok((await post(P + "/api/set", { path: "x/y", data: 1 }, { "X-Table-Key": tk })).r.status === 403, "table key cannot write");
const nk = (await post(P + "/api/newtablekey", {}, K)).j.key;
await wait(300);
ok(nk !== tk && (await J(P + "/api/tstate", { headers: { "X-Table-Key": tk } })).r.status === 403, "old table link stops working");
const dm2 = await sock(P + "/ws", "dm." + s.key); await wait(300);
ok(dm2.got[0]?.type === "sync" && dm2.got[0].players.length === 1 && dm2.got[0].title === "Dragon Keep", "reconnecting DM gets a full sync");
for (const x of [dm.ws, pl.ws, pl2.ws, dm2.ws, tv.ws]) try { x.close(); } catch {}
console.log(fails ? fails + " FAILED" : "ALL PASSED");
process.exit(fails ? 1 : 0);
