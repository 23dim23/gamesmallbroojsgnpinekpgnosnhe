import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { RefreshCw, Trophy, X } from 'lucide-react';
import {
  fetchGlobalLeaderboard,
  signInWithGoogle,
  type LeaderboardRecord,
} from '../services/firebase.ts';

interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  localBestScore: number;
  localBestLevel: number;
}

export function LeaderboardModal({
  open,
  onClose,
  user,
  localBestScore,
  localBestLevel,
}: LeaderboardModalProps) {
  const [rows, setRows] = useState<LeaderboardRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const loadLeaderboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchGlobalLeaderboard(25);
      setRows(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось загрузить таблицу лидеров'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadLeaderboard();
    }
  }, [open, loadLeaderboard]);

  if (!open) return null;

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      await loadLeaderboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка входа через Google');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="leaderboard-title"
    >
      <div className="w-full max-w-2xl bg-[#0e1528] border border-white/12 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2
                id="leaderboard-title"
                className="text-lg font-bold text-white font-[var(--font-display)]"
              >
                Глобальная таблица лидеров
              </h2>
              <p className="text-xs text-slate-400">
                Ваш локальный рекорд: {localBestScore.toLocaleString('ru-RU')} · Уровень{' '}
                {localBestLevel}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadLeaderboard()}
              disabled={loading}
              aria-label="Обновить таблицу лидеров"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Закрыть"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/8 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!user && (
          <div className="px-6 py-3.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-amber-100">
              Войдите через Google, чтобы публиковать рекорды в общий рейтинг.
            </p>
            <button
              type="button"
              onClick={() => void handleSignIn()}
              disabled={authBusy}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-60"
            >
              {authBusy ? 'Вход...' : 'Войти через Google'}
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4">
          {error ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => void loadLeaderboard()}
                className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white transition-colors cursor-pointer"
              >
                Повторить попытку
              </button>
            </div>
          ) : loading && rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Загрузка рейтинга...
            </div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm text-slate-300 font-medium">
                Таблица лидеров пока пуста
              </p>
              <p className="text-xs text-slate-400">
                Сыграйте первую партию и станьте первым в рейтинге!
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-xs text-slate-400">
                  <th className="py-2.5 pr-3 font-medium w-12">#</th>
                  <th className="py-2.5 px-3 font-medium">Игрок</th>
                  <th className="py-2.5 px-3 font-medium text-right">Уровень</th>
                  <th className="py-2.5 px-3 font-medium text-right">Комбо</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Очки</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6 text-sm">
                {rows.map((row, idx) => {
                  const isSelf = user?.uid === row.uid;
                  return (
                    <tr
                      key={row.uid}
                      className={
                        isSelf ? 'bg-amber-500/10 text-white' : 'text-slate-200'
                      }
                    >
                      <td className="py-3 pr-3 font-mono tabular-nums text-xs text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-white/25"
                            style={{ backgroundColor: row.avatarColor }}
                          />
                          <span className="truncate font-medium">
                            {row.displayName}
                            {isSelf ? ' (Вы)' : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                        {row.maxLevel}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-400">
                        x{row.maxCombo}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono tabular-nums font-bold text-amber-300">
                        {row.bestScore.toLocaleString('ru-RU')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
