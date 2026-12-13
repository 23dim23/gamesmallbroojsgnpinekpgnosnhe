import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Flame,
  LogIn,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  HelixCanvas,
  type GameHudTelemetry,
  type OpponentScreenTag,
} from './game/HelixCanvas.tsx';
import { LEVEL_THEMES } from './game/levelGenerator.ts';
import { soundEngine } from './game/sound.ts';
import {
  auth,
  fetchUserStats,
  saveRunToFirestore,
  signInWithGoogle,
  signOutUser,
} from './services/firebase.ts';
import { useMultiplayerSocket } from './services/useMultiplayerSocket.ts';
import { LeaderboardModal } from './components/LeaderboardModal.tsx';
import { MultiplayerModal } from './components/MultiplayerModal.tsx';

const BALL_COLORS = [
  '#38bdf8',
  '#f43f5e',
  '#f59e0b',
  '#10b981',
  '#a855f7',
  '#fb923c',
];

const QUICK_EMOTES = ['🔥', '⚡', '👏', '😎'];

const LS_BEST_SCORE = 'helix_prism_best_score';
const LS_BEST_LEVEL = 'helix_prism_best_level';
const LS_PLAYER_NAME = 'helix_prism_player_name';
const LS_BALL_COLOR = 'helix_prism_ball_color';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [playerName, setPlayerName] = useState<string>(
    () => localStorage.getItem(LS_PLAYER_NAME) || 'Прыгун'
  );
  const [ballColor, setBallColor] = useState<string>(
    () => localStorage.getItem(LS_BALL_COLOR) || BALL_COLORS[0]
  );
  const [localBestScore, setLocalBestScore] = useState<number>(() =>
    Number(localStorage.getItem(LS_BEST_SCORE) || '0')
  );
  const [localBestLevel, setLocalBestLevel] = useState<number>(() =>
    Number(localStorage.getItem(LS_BEST_LEVEL) || '1')
  );

  const [mode, setMode] = useState<'menu' | 'playing' | 'paused' | 'gameover'>('menu');
  const [muted, setMuted] = useState(false);
  const [soloSeed, setSoloSeed] = useState<number>(() =>
    Math.floor(Math.random() * 90000000) + 1000
  );
  const [resetToken, setResetToken] = useState(0);

  const [hud, setHud] = useState<GameHudTelemetry>({
    score: 0,
    level: 1,
    ringIndex: 0,
    totalRings: 13,
    combo: 0,
    isFireball: false,
    y: 2.2,
    towerAngle: 0,
    stunned: false,
  });

  const [lastRunStats, setLastRunStats] = useState<{
    score: number;
    level: number;
    maxCombo: number;
    isNewRecord: boolean;
  } | null>(null);

  const [levelBanner, setLevelBanner] = useState<string | null>(null);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [multiplayerOpen, setMultiplayerOpen] = useState(false);
  const [opponentTags, setOpponentTags] = useState<OpponentScreenTag[]>([]);

  const mp = useMultiplayerSocket();

  // Sync Firebase Auth & user stats
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        if (nextUser.displayName && !localStorage.getItem(LS_PLAYER_NAME)) {
          setPlayerName(nextUser.displayName.slice(0, 20));
        }
        try {
          const stats = await fetchUserStats(nextUser.uid);
          if (stats) {
            setLocalBestScore((prev) => Math.max(prev, stats.bestScore));
            setLocalBestLevel((prev) => Math.max(prev, stats.maxLevel));
          }
        } catch {
          // Ignore stats load errors on boot
        }
      }
    });
    return unsub;
  }, []);

  const handleNameChange = (name: string) => {
    setPlayerName(name);
    localStorage.setItem(LS_PLAYER_NAME, name);
  };

  const handleColorChange = (hex: string) => {
    setBallColor(hex);
    localStorage.setItem(LS_BALL_COLOR, hex);
  };

  // Automatically sync game state with Multiplayer Room status
  const isMultiplayerActive = Boolean(mp.room);
  useEffect(() => {
    if (!mp.room) return;
    if (mp.room.status === 'countdown') {
      setMultiplayerOpen(false);
      setMode('menu');
      setResetToken((t) => t + 1);
      soundEngine.playTick(false);
    } else if (mp.room.status === 'playing') {
      setMultiplayerOpen(false);
      setMode('playing');
      soundEngine.playTick(true);
    } else if (mp.room.status === 'finished') {
      setMode('gameover');
      // Persist multiplayer score & check if player won
      const sorted = [...mp.room.players].sort((a, b) => b.score - a.score);
      const won = sorted[0]?.id === mp.playerId && mp.room.players.length > 1;
      if (user && hud.score > 0) {
        void saveRunToFirestore({
          user,
          displayName: playerName,
          avatarColor: ballColor,
          score: hud.score,
          level: hud.level,
          maxCombo: hud.combo,
          wonMultiplayer: won,
        });
      }
    }
  }, [mp.room?.status, mp.room?.countdown]);

  const activeSeed = mp.room ? mp.room.seed : soloSeed;
  const activePlaying =
    mode === 'playing' && (!mp.room || mp.room.status === 'playing');

  const handleTelemetry = useCallback(
    (data: GameHudTelemetry) => {
      setHud(data);
      if (mp.room && mp.room.status === 'playing') {
        mp.sendTelemetry({
          score: data.score,
          level: data.level,
          ringIndex: data.ringIndex,
          combo: data.combo,
          isFireball: data.isFireball,
          y: data.y,
          towerAngle: data.towerAngle,
          stunned: data.stunned,
        });
      }
    },
    [mp.room?.status, mp.sendTelemetry]
  );

  const handleGameOver = useCallback(
    (finalScore: number, level: number, maxCombo: number) => {
      const isNewRecord = finalScore > localBestScore;
      if (finalScore > localBestScore) {
        setLocalBestScore(finalScore);
        localStorage.setItem(LS_BEST_SCORE, String(finalScore));
      }
      if (level > localBestLevel) {
        setLocalBestLevel(level);
        localStorage.setItem(LS_BEST_LEVEL, String(level));
      }
      setLastRunStats({ score: finalScore, level, maxCombo, isNewRecord });
      setMode('gameover');

      if (user && finalScore > 0) {
        void saveRunToFirestore({
          user,
          displayName: playerName,
          avatarColor: ballColor,
          score: finalScore,
          level,
          maxCombo,
        });
      }
    },
    [localBestScore, localBestLevel, user, playerName, ballColor]
  );

  const handleLevelComplete = useCallback((lvl: number, bonus: number) => {
    setLevelBanner(`Уровень ${lvl} пройден · +${bonus}`);
    setTimeout(() => setLevelBanner(null), 1600);
  }, []);

  const startSoloGame = () => {
    if (mp.room) {
      mp.leaveRoom();
    }
    setLastRunStats(null);
    setSoloSeed(Math.floor(Math.random() * 90000000) + 1000);
    setResetToken((t) => t + 1);
    setMode('playing');
  };

  const toggleMute = () => {
    const next = !muted;
    soundEngine.muted = next;
    setMuted(next);
  };

  const currentTheme = LEVEL_THEMES[(hud.level - 1) % LEVEL_THEMES.length];
  const progressPct =
    hud.totalRings > 0
      ? Math.min(100, Math.round((hud.ringIndex / hud.totalRings) * 100))
      : 0;

  const sortedRacers = useMemo(() => {
    if (!mp.room) return [];
    return [...mp.room.players].sort((a, b) => b.score - a.score);
  }, [mp.room]);

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#080b16]">
      {/* 3D WebGL Viewport */}
      <HelixCanvas
        seed={activeSeed}
        ballColor={ballColor}
        active={activePlaying}
        paused={mode === 'paused'}
        resetToken={resetToken}
        isMultiplayer={isMultiplayerActive}
        localPlayerId={mp.playerId}
        opponents={mp.room?.players ?? []}
        onTelemetry={handleTelemetry}
        onGameOver={handleGameOver}
        onLevelComplete={handleLevelComplete}
        onOpponentTags={setOpponentTags}
      />

      {/* Live 3D Opponent Screen Tags */}
      {isMultiplayerActive &&
        activePlaying &&
        opponentTags.map((tag) => (
          <div
            key={tag.id}
            style={{
              transform: `translate3d(${tag.x}px, ${tag.y}px, 0) translate(-50%, -50%)`,
            }}
            className="pointer-events-none fixed top-0 left-0 z-10 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#090e1c]/90 border border-white/15 text-xs text-white shadow-lg"
          >
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: tag.color }}
            />
            <span className="font-semibold truncate max-w-[90px]">{tag.name}</span>
            <span className="text-slate-400 font-mono tabular-nums">
              Ур.{tag.level}
              {tag.offscreen === 'above' ? ' ↑' : tag.offscreen === 'below' ? ' ↓' : ''}
            </span>
          </div>
        ))}

      {/* Top HUD Bar */}
      <header className="pointer-events-none fixed top-0 inset-x-0 z-20 flex items-start justify-between gap-4 px-4 sm:px-6 pt-4">
        {/* Left: Brand & Level */}
        <div className="pointer-events-auto flex flex-col gap-0.5 bg-[#0a1020]/90 border border-white/12 rounded-xl px-4 py-2.5">
          <span className="text-base sm:text-lg font-extrabold tracking-tight text-white font-[var(--font-display)] whitespace-nowrap">
            Helix Prism
          </span>
          <span className="text-xs text-slate-400 whitespace-nowrap">
            Уровень <strong className="text-white tabular-nums">{hud.level}</strong> ·{' '}
            {currentTheme.name}
          </span>
        </div>

        {/* Center: Live Score & Progress */}
        {mode !== 'menu' && (
          <div className="flex flex-col items-center gap-1.5 bg-[#0a1020]/90 border border-white/12 rounded-xl px-5 py-2 min-w-[160px]">
            <div className="text-2xl sm:text-3xl font-extrabold text-white font-[var(--font-display)] tabular-nums leading-none">
              {hud.score.toLocaleString('ru-RU')}
            </div>
            <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-amber-400 transition-transform duration-150 origin-left"
                style={{ transform: `scaleX(${progressPct / 100})` }}
              />
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-300 tabular-nums">
              <span>
                Кольцо {hud.ringIndex}/{hud.totalRings}
              </span>
              {hud.isFireball ? (
                <span className="flex items-center gap-1 text-orange-400 font-bold">
                  <Flame className="w-3.5 h-3.5" />
                  Огненный шар!
                </span>
              ) : hud.combo > 1 ? (
                <span className="text-amber-300 font-semibold">Комбо x{hud.combo}</span>
              ) : null}
            </div>
          </div>
        )}

        {/* Right: Actions */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLeaderboardOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0a1020]/90 hover:bg-[#131d38] border border-white/12 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trophy className="w-4 h-4 text-amber-400" />
            <span className="hidden sm:inline">Лидеры</span>
          </button>

          <button
            type="button"
            onClick={() => setMultiplayerOpen(true)}
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0a1020]/90 hover:bg-[#131d38] border border-white/12 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Users className="w-4 h-4 text-sky-400" />
            <span className="hidden sm:inline">
              {mp.room ? `Комната ${mp.room.roomId}` : 'Мультиплеер'}
            </span>
          </button>

          {mode === 'playing' && !isMultiplayerActive && (
            <button
              type="button"
              onClick={() => setMode('paused')}
              aria-label="Пауза"
              className="p-2.5 rounded-xl bg-[#0a1020]/90 hover:bg-[#131d38] border border-white/12 text-white transition-colors cursor-pointer"
            >
              <Pause className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Включить звук' : 'Выключить звук'}
            className="p-2.5 rounded-xl bg-[#0a1020]/90 hover:bg-[#131d38] border border-white/12 text-white transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-4 h-4 text-slate-400" /> : <Volume2 className="w-4 h-4" />}
          </button>

          {authReady && (
            <button
              type="button"
              onClick={() =>
                user ? void signOutUser() : void signInWithGoogle()
              }
              title={user ? `Выйти (${user.displayName ?? ''})` : 'Войти через Google'}
              className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-[#0a1020]/90 hover:bg-[#131d38] border border-white/12 text-xs font-semibold text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user ? (
                <>
                  <LogOut className="w-4 h-4 text-slate-300" />
                  <span className="hidden md:inline max-w-[110px] truncate">
                    {user.displayName || 'Профиль'}
                  </span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4 text-amber-400" />
                  <span className="hidden md:inline">Войти</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Level Complete Floating Toast */}
      {levelBanner && (
        <div className="pointer-events-none fixed top-24 left-1/2 -translate-x-1/2 z-20 px-5 py-2.5 rounded-xl bg-amber-500 text-slate-950 font-bold text-sm shadow-xl font-[var(--font-display)]">
          {levelBanner}
        </div>
      )}

      {/* Stunned Banner in Multiplayer */}
      {hud.stunned && activePlaying && (
        <div className="pointer-events-none fixed top-24 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-xl bg-rose-600/95 text-white font-semibold text-xs shadow-lg">
          Опасный сектор! Сброс комбо...
        </div>
      )}

      {/* Multiplayer Live Leaderboard & Quick Emotes Dock */}
      {mp.room && activePlaying && (
        <div className="fixed bottom-4 left-4 right-4 z-20 flex flex-wrap items-end justify-between gap-3 pointer-events-none">
          <div className="pointer-events-auto bg-[#0a1020]/92 border border-white/12 rounded-xl p-3 min-w-[220px] max-w-[280px] space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-400 pb-1 border-b border-white/10">
              <span>Гонка · {mp.room.roomId}</span>
              {mp.room.matchType === 'sprint90' && (
                <span className="font-mono tabular-nums font-bold text-amber-300">
                  {formatTime(mp.room.timeRemainingSec)}
                </span>
              )}
            </div>
            <div className="space-y-1">
              {sortedRacers.slice(0, 4).map((p, idx) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono tabular-nums text-slate-400 w-3">
                      {idx + 1}
                    </span>
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                    <span
                      className={`truncate ${
                        p.id === mp.playerId
                          ? 'text-white font-bold'
                          : 'text-slate-300'
                      }`}
                    >
                      {p.name}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-amber-300 font-semibold">
                    {p.score}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="pointer-events-auto flex flex-col items-end gap-2">
            {mp.emotes.length > 0 && (
              <div className="flex flex-col items-end gap-1">
                {mp.emotes.map((e) => (
                  <div
                    key={e.id}
                    className="px-3 py-1 rounded-lg bg-[#0a1020]/90 border border-white/12 text-xs text-white"
                  >
                    <span className="text-slate-300">{e.playerName}:</span> {e.emote}
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1.5 bg-[#0a1020]/92 border border-white/12 rounded-xl p-1.5">
              {QUICK_EMOTES.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => mp.sendEmote(em)}
                  className="w-9 h-9 rounded-lg hover:bg-white/10 text-base flex items-center justify-center transition-colors cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Subtle Controls Hint during solo play */}
      {mode === 'playing' && !isMultiplayerActive && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-10 px-4 py-1.5 rounded-lg bg-[#0a1020]/80 border border-white/10 text-xs text-slate-300 whitespace-nowrap">
          Тяните мышью / пальцем или нажмите A / D и стрелки ← →
        </div>
      )}

      {/* Multiplayer Countdown Overlay */}
      {mp.room?.status === 'countdown' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/50 pointer-events-none">
          <div className="text-center space-y-2">
            <div className="text-7xl font-extrabold text-amber-400 font-[var(--font-display)] tabular-nums">
              {mp.room.countdown > 0 ? mp.room.countdown : 'СТАРТ!'}
            </div>
            <p className="text-sm text-slate-200 font-medium">
              Приготовьтесь к синхронному спуску
            </p>
          </div>
        </div>
      )}

      {/* Main Menu Overlay */}
      {mode === 'menu' && mp.room?.status !== 'countdown' && (
        <div className="fixed inset-0 z-20 flex items-center justify-center p-4 pointer-events-none">
          <div className="pointer-events-auto w-full max-w-md bg-[#0b1121]/94 border border-white/14 rounded-2xl p-6 sm:p-7 shadow-2xl space-y-6">
            <div className="space-y-2 text-center">
              <h1 className="text-3xl sm:text-4xl font-extrabold text-white font-[var(--font-display)] tracking-tight">
                Helix Prism
              </h1>
              <p className="text-sm text-slate-300">
                Бесконечная 3D-башня, плавная физика отскока, комбо огненного шара и живые
                гонки с друзьями.
              </p>
            </div>

            <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-[#070b16] border border-white/10 text-xs">
              <div>
                <div className="text-slate-400">Лучший результат</div>
                <div className="text-base font-bold text-amber-300 font-mono tabular-nums mt-0.5">
                  {localBestScore.toLocaleString('ru-RU')}
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-400">Макс. уровень</div>
                <div className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
                  {localBestLevel}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-300 text-center">
                Цвет шара
              </div>
              <div className="flex items-center justify-center gap-3">
                {BALL_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => handleColorChange(hex)}
                    aria-label={`Цвет шара ${hex}`}
                    className={`w-8 h-8 rounded-full transition-transform cursor-pointer ${
                      ballColor === hex
                        ? 'ring-2 ring-white scale-115'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={startSoloGame}
                className="w-full flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Играть (Бесконечные уровни)
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setMultiplayerOpen(true)}
                  className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Users className="w-4 h-4" />
                  Мультиплеер
                </button>
                <button
                  type="button"
                  onClick={() => setLeaderboardOpen(true)}
                  className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 text-white font-semibold text-xs transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trophy className="w-4 h-4 text-amber-400" />
                  Таблица лидеров
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pause Overlay */}
      {mode === 'paused' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-sm bg-[#0b1121] border border-white/14 rounded-2xl p-6 text-center space-y-5 shadow-2xl">
            <h2 className="text-2xl font-bold text-white font-[var(--font-display)]">
              Пауза
            </h2>
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setMode('playing')}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
              >
                Продолжить
              </button>
              <button
                type="button"
                onClick={startSoloGame}
                className="w-full py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                Начать заново
              </button>
              <button
                type="button"
                onClick={() => setMode('menu')}
                className="w-full py-2.5 rounded-xl text-slate-400 hover:text-white text-xs font-medium transition-colors cursor-pointer"
              >
                В главное меню
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Game Over / Multiplayer Results Overlay */}
      {mode === 'gameover' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md bg-[#0b1121] border border-white/14 rounded-2xl p-6 shadow-2xl space-y-5">
            {mp.room ? (
              <>
                <div className="text-center space-y-1">
                  <h2 className="text-2xl font-extrabold text-white font-[var(--font-display)]">
                    Финиш заезда!
                  </h2>
                  <p className="text-xs text-slate-400">
                    Итоги комнаты {mp.room.name} ({mp.room.roomId})
                  </p>
                </div>

                <div className="divide-y divide-white/8 border border-white/10 rounded-xl overflow-hidden">
                  {sortedRacers.map((p, idx) => (
                    <div
                      key={p.id}
                      className={`flex items-center justify-between px-4 py-3 text-sm ${
                        p.id === mp.playerId ? 'bg-amber-500/12' : 'bg-[#080d1b]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono tabular-nums text-xs text-slate-400 w-4">
                          #{idx + 1}
                        </span>
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="font-semibold text-white truncate">
                          {p.name}
                          {p.id === mp.playerId ? ' (Вы)' : ''}
                        </span>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <span className="font-bold text-amber-300">
                          {p.score.toLocaleString('ru-RU')}
                        </span>
                        <span className="text-xs text-slate-400 ml-2">Ур.{p.level}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      mp.leaveRoom();
                      setMode('menu');
                    }}
                    className="flex-1 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs transition-colors cursor-pointer"
                  >
                    Выйти в меню
                  </button>
                  {mp.room.hostId === mp.playerId && (
                    <button
                      type="button"
                      onClick={() => mp.restartMatch()}
                      className="flex-1 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors cursor-pointer"
                    >
                      Реванш!
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="text-center space-y-1">
                  <h2 className="text-2xl font-extrabold text-white font-[var(--font-display)]">
                    Игра окончена
                  </h2>
                  {lastRunStats?.isNewRecord && (
                    <p className="text-xs font-bold text-amber-400">
                      Новый личный рекорд!
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="p-3 rounded-xl bg-[#070b16] border border-white/10">
                    <div className="text-xs text-slate-400">Очки</div>
                    <div className="text-lg font-bold text-amber-300 font-mono tabular-nums mt-0.5">
                      {(lastRunStats?.score ?? hud.score).toLocaleString('ru-RU')}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#070b16] border border-white/10">
                    <div className="text-xs text-slate-400">Уровень</div>
                    <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
                      {lastRunStats?.level ?? hud.level}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#070b16] border border-white/10">
                    <div className="text-xs text-slate-400">Макс. комбо</div>
                    <div className="text-lg font-bold text-sky-300 font-mono tabular-nums mt-0.5">
                      x{lastRunStats?.maxCombo ?? hud.combo}
                    </div>
                  </div>
                </div>

                {!user && (
                  <button
                    type="button"
                    onClick={() => void signInWithGoogle()}
                    className="w-full py-2.5 px-4 rounded-xl bg-white/8 hover:bg-white/14 border border-white/12 text-xs font-medium text-slate-200 transition-colors cursor-pointer"
                  >
                    Войти через Google для сохранения в таблицу лидеров
                  </button>
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setMode('menu')}
                    className="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    Меню
                  </button>
                  <button
                    type="button"
                    onClick={startSoloGame}
                    className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    Сыграть ещё
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <LeaderboardModal
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        user={user}
        localBestScore={localBestScore}
        localBestLevel={localBestLevel}
      />

      <MultiplayerModal
        open={multiplayerOpen}
        onClose={() => setMultiplayerOpen(false)}
        connected={mp.connected}
        playerId={mp.playerId}
        room={mp.room}
        wsError={mp.wsError}
        clearError={mp.clearError}
        playerName={playerName}
        onChangePlayerName={handleNameChange}
        ballColor={ballColor}
        onChangeBallColor={handleColorChange}
        ballColors={BALL_COLORS}
        onCreateRoom={mp.createRoom}
        onJoinRoom={mp.joinRoom}
        onLeaveRoom={mp.leaveRoom}
        onSetReady={mp.setReady}
        onStartMatch={mp.startMatch}
      />
    </div>
  );
}
