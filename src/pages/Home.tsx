/**
 * Home.tsx — page shell: canvas + HUD root + menu/lobby/results overlays.
 * React owns the chrome; the game loop lives in src/game and never re-renders.
 */

import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { startGame, stopGame, gameBus, actions, type Screen, type UiEvent } from "@/game/boot";
import type { Difficulty, PlayerInfo, RoomInfo } from "@contracts/protocol";
import { trpc } from "@/providers/trpc";
import { settings, SENS_MAX, SENS_MIN, KB_MAX, KB_MIN } from "@/game/settings";
import { storage } from "@/game/storage";
import { WEAPONS, WEAPON_ORDER, isWeaponId, type WeaponId } from "@contracts/weapons";
import "@/landing/play.css";

interface EndedData {
  results: PlayerInfo[];
  winner: string;
  reason: string;
  youWon: boolean;
  code: string;
}

const NAME_KEY = "voidstrike.name";
const DIFF_KEY = "voidstrike.difficulty";
const DIFF_LIST: { id: Difficulty; label: string }[] = [
  { id: "low", label: "LOW" },
  { id: "medium", label: "MEDIUM" },
  { id: "high", label: "HIGH" },
];

function DifficultyPicker({ value, onChange, disabled }: { value: Difficulty; onChange: (d: Difficulty) => void; disabled?: boolean }) {
  return (
    <div className="diff-picker">
      {DIFF_LIST.map((d) => (
        <button
          key={d.id}
          type="button"
          disabled={disabled}
          className={`diff-btn ${d.id}${value === d.id ? " on" : ""}`}
          onClick={() => onChange(d.id)}
        >
          {d.label}
        </button>
      ))}
    </div>
  );
}

export default function Home() {
  // /play?code=ABCD (from the landing page's join form) opens the join row with the code filled in
  const [searchParams] = useSearchParams();
  const initialCode = (searchParams.get("code") ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 4);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<Screen>("menu");
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [playerId, setPlayerId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<EndedData | null>(null);
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem(NAME_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [code, setCode] = useState(initialCode);
  const [difficulty, setDifficulty] = useState<Difficulty>(() => {
    try {
      const v = localStorage.getItem(DIFF_KEY);
      return v === "low" || v === "medium" || v === "high" ? v : "medium";
    } catch {
      return "medium";
    }
  });
  const [weapon, setWeaponState] = useState<WeaponId>(() => {
    const w = storage.get<string>("weapon", "laser");
    return isWeaponId(w) ? w : "laser";
  });
  const pickWeapon = (w: WeaponId) => {
    setWeaponState(w);
    actions.setWeapon(w);
  };
  const pickDifficulty = (d: Difficulty) => {
    setDifficulty(d);
    try {
      localStorage.setItem(DIFF_KEY, d);
    } catch {
      /* ignore */
    }
  };
  const [joinOpen, setJoinOpen] = useState(initialCode.length > 0);
  const [tab, setTab] = useState<"pilots" | "settings" | "controls">("pilots");
  const [copied, setCopied] = useState(false);

  const [prefs, setPrefs] = useState(settings.get());
  useEffect(() => settings.subscribe(() => setPrefs(settings.get())), []);

  const leaderboard = trpc.leaderboard.top.useQuery(undefined, {
    refetchInterval: 15_000,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const root = rootRef.current;
    if (!canvas || !root) return;
    startGame(canvas, root);
    const off = gameBus.on((e: UiEvent) => {
      switch (e.type) {
        case "screen":
          setScreen(e.screen);
          if (e.screen !== "game") setEnded(null);
          break;
        case "room":
          setRoom(e.room);
          setPlayerId(e.playerId);
          // rematch (countdown) or back to lobby: the results panel must close
          if (e.room.phase === "lobby" || e.room.phase === "countdown") setEnded(null);
          break;
        case "error":
          setError(e.message);
          setTimeout(() => setError(null), 5000);
          break;
        case "ended":
          setEnded({ results: e.results, winner: e.winner, reason: e.reason, youWon: e.youWon, code: e.code });
          break;
        case "countdown":
          break;
      }
    });
    return () => {
      off();
      stopGame();
    };
  }, []);

  const saveName = () => {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* private mode */
    }
  };
  const pilotName = name.trim() || "Pilot";

  const copyCode = () => {
    if (!room) return;
    void navigator.clipboard?.writeText(room.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const me = room?.players.find((p) => p.id === playerId);
  const isHost = !!me?.host;

  return (
    <div id="game-root" ref={rootRef}>
      <canvas id="game-canvas" ref={canvasRef} />
      <div id="hud-root" />

      {/* ── MENU ── */}
      {screen === "menu" && (
        <div className="ui-screen ui-menu">
          <div className="menu-panel">
            <Link to="/" className="back-link">
              ← Back to site
            </Link>
            <h1 className="game-title">
              VOIDSTRIKE <span>ARENA</span>
            </h1>
            <p className="game-sub">3D space dogfights · multiplayer</p>

            <label className="field-label">CALLSIGN</label>
            <input
              className="ui-input"
              placeholder="Enter your callsign"
              value={name}
              maxLength={16}
              onChange={(e) => setName(e.target.value)}
            />

            <label className="field-label">AI DIFFICULTY</label>
            <DifficultyPicker value={difficulty} onChange={pickDifficulty} />

            <label className="field-label">WEAPON</label>
            <div className="diff-picker weapon-picker">
              {WEAPON_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`diff-btn wp-${id}${weapon === id ? " on" : ""}`}
                  title={WEAPONS[id].tagline}
                  onClick={() => pickWeapon(id)}
                >
                  {WEAPONS[id].name.split(" ")[0]}
                </button>
              ))}
            </div>
            <div className="weapon-hint">{WEAPONS[weapon].tagline} · change it at respawn too</div>

            <button
              className="ui-btn primary"
              onClick={() => {
                saveName();
                actions.solo(pilotName, difficulty);
              }}
            >
              ⚔ DEPLOY SOLO <small>vs AI drones</small>
            </button>

            <div className="menu-divider"><span>MULTIPLAYER</span></div>

            <div className="btn-row">
              <button
                className="ui-btn"
                onClick={() => {
                  saveName();
                  actions.create(pilotName, difficulty);
                }}
              >
                ✦ CREATE ROOM <small>invite friends</small>
              </button>
              <button className={`ui-btn${joinOpen ? " active" : ""}`} onClick={() => setJoinOpen((v) => !v)}>
                ⌁ JOIN ROOM <small>have a code?</small>
              </button>
            </div>
            {joinOpen && (
              <div className="join-row">
                <input
                  className="ui-input code"
                  placeholder="CODE"
                  value={code}
                  maxLength={4}
                  autoFocus
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                />
                <button
                  className="ui-btn primary"
                  disabled={code.length !== 4}
                  onClick={() => {
                    saveName();
                    actions.join(code, pilotName);
                  }}
                >
                  JOIN
                </button>
              </div>
            )}

            {error && <div className="ui-error">{error}</div>}
          </div>

          <div className="side-panel">
            <div className="tabs">
              <button className={`tab${tab === "pilots" ? " on" : ""}`} onClick={() => setTab("pilots")}>TOP PILOTS</button>
              <button className={`tab${tab === "settings" ? " on" : ""}`} onClick={() => setTab("settings")}>SETTINGS</button>
              <button className={`tab${tab === "controls" ? " on" : ""}`} onClick={() => setTab("controls")}>CONTROLS</button>
            </div>

            {tab === "pilots" && (
              <div className="tab-body">
                {leaderboard.data && leaderboard.data.length > 0 ? (
                  <table className="lb-table">
                    <thead>
                      <tr>
                        <th></th>
                        <th>PILOT</th>
                        <th>K</th>
                        <th>D</th>
                        <th>WINS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.data.map((p, i) => (
                        <tr key={p.name}>
                          <td>{i + 1}</td>
                          <td>{p.name}</td>
                          <td>{p.kills}</td>
                          <td>{p.deaths}</td>
                          <td>{p.wins}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : leaderboard.isError ? (
                  <p className="lb-empty">Leaderboard is unavailable right now.</p>
                ) : (
                  <p className="lb-empty">No pilots on record yet. Finish a match to get on the board.</p>
                )}
              </div>
            )}

            {tab === "settings" && (
              <div className="tab-body">
                <label className="set-row">
                  <span>Sensitivity</span>
                  <input type="range" min={SENS_MIN} max={SENS_MAX} step={0.05} value={prefs.sens} onChange={(e) => settings.set({ sens: Number(e.target.value) })} />
                  <output>{prefs.sens.toFixed(2)}×</output>
                </label>
                <label className="set-row">
                  <span>Aim assist</span>
                  <input type="range" min={0} max={1} step={0.05} value={prefs.assist} onChange={(e) => settings.set({ assist: Number(e.target.value) })} />
                  <output>{prefs.assist === 0 ? "OFF" : `${Math.round(prefs.assist * 100)}%`}</output>
                </label>
                <label className="set-row">
                  <span>Arrow-key turn</span>
                  <input type="range" min={KB_MIN} max={KB_MAX} step={0.1} value={prefs.kbTurn} onChange={(e) => settings.set({ kbTurn: Number(e.target.value) })} />
                  <output>{prefs.kbTurn.toFixed(1)}×</output>
                </label>
                <label className="set-row">
                  <span>Smoothing</span>
                  <input type="range" min={0} max={1} step={0.05} value={prefs.smoothing} onChange={(e) => settings.set({ smoothing: Number(e.target.value) })} />
                  <output>{prefs.smoothing === 0 ? "OFF" : `${Math.round(prefs.smoothing * 100)}%`}</output>
                </label>
                <label className="set-row check">
                  <span>Mouse click fires</span>
                  <input type="checkbox" checked={prefs.mouseFire} onChange={(e) => settings.set({ mouseFire: e.target.checked })} />
                </label>
                <label className="set-row check">
                  <span>Invert Y</span>
                  <input type="checkbox" checked={prefs.invertY} onChange={(e) => settings.set({ invertY: e.target.checked })} />
                </label>
                <small className="set-hint">Mouse / touchpad and arrow keys both steer · Space always fires · In a match: [ ] sensitivity · I invert · K assist level</small>
              </div>
            )}

            {tab === "controls" && (
              <div className="tab-body">
                <div className="menu-keys">
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm">W</kbd><kbd className="kc sm">A</kbd><kbd className="kc sm">S</kbd><kbd className="kc sm">D</kbd></div><span>Fly</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm wide">SHIFT</kbd></div><span>Boost</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm">R</kbd><kbd className="kc sm">F</kbd></div><span>Up / down</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm">Q</kbd><kbd className="kc sm">E</kbd></div><span>Roll</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm wide">SPACE</kbd></div><span>Fire (or click)</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm wide">TAB</kbd></div><span>Scoreboard</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm">H</kbd></div><span>Show / hide help</span></div>
                  <div className="hc-row"><div className="hc-keys"><kbd className="kc sm">M</kbd></div><span>Mute</span></div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── LOBBY ── */}
      {screen === "lobby" && room && (
        <div className="ui-screen ui-lobby">
          <div className="lobby-panel">
            <h2>ROOM {room.code}</h2>
            <button className="code-chip" onClick={copyCode} title="Copy code">
              {copied ? "COPIED ✓" : `${room.code} ⧉`}
            </button>
            <p className="lobby-sub">Share the code — friends join from the main menu</p>

            <ul className="player-list">
              {room.players.map((p) => (
                <li key={p.id} className={p.id === playerId ? "me" : ""}>
                  <span className="p-name">
                    {p.name}
                    {p.isBot && <em>AI</em>}
                  </span>
                  {p.host && <span className="p-host">HOST</span>}
                  {p.id === playerId && <span className="p-you">YOU</span>}
                </li>
              ))}
            </ul>

            <div className="lobby-actions">
              <div className="diff-label">AI DIFFICULTY</div>
              <DifficultyPicker value={room.difficulty} onChange={(d) => actions.setDifficulty(d)} disabled={!isHost} />
              {isHost ? (
                <>
                  <button className="ui-btn primary" onClick={() => actions.start()}>
                    ▶ START MATCH
                  </button>
                  <div className="lobby-row">
                    <button className="ui-btn small" onClick={() => actions.addBot()}>
                      + ADD DRONE
                    </button>
                    <button className="ui-btn small" onClick={() => actions.removeBot()}>
                      − REMOVE
                    </button>
                  </div>
                </>
              ) : (
                <p className="wait-host">Waiting for the host to launch…</p>
              )}
              <button className="ui-btn ghost" onClick={() => actions.leave()}>
                LEAVE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── RESULTS ── */}
      {screen === "game" && ended && (
        <div className="ui-screen ui-ended">
          <div className="ended-panel">
            <h2 className={ended.youWon ? "won" : "lost"}>
              {ended.youWon ? "🏆 VICTORY" : ended.reason === "killTarget" ? "MATCH OVER" : "TIME UP"}
            </h2>
            <p className="ended-sub">
              {ended.reason === "killTarget"
                ? "Kill target reached"
                : "The clock ran out"}
              {room && <span> · room {room.code}</span>}
            </p>
            <table className="results-table">
              <thead>
                <tr>
                  <th>PILOT</th>
                  <th>KILLS</th>
                  <th>DEATHS</th>
                </tr>
              </thead>
              <tbody>
                {[...ended.results]
                  .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
                  .map((p) => (
                    <tr key={p.id} className={`${p.id === playerId ? "me" : ""} ${p.id === ended.winner ? "winner" : ""}`}>
                      <td>
                        {p.name}
                        {p.isBot && <em> AI</em>}
                        {p.id === ended.winner && " 👑"}
                      </td>
                      <td>{p.kills}</td>
                      <td>{p.deaths}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <div className="ended-actions">
              {isHost ? (
                <button className="ui-btn primary" onClick={() => actions.start()}>
                  ↻ REMATCH
                </button>
              ) : (
                <p className="wait-host">Waiting for host to rematch…</p>
              )}
              <button className="ui-btn ghost" onClick={() => actions.leave()}>
                LEAVE TO MENU
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
