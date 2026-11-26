import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../shared/lib/http';
import { matchesSearch } from '../../shared/lib/search';
import { MeuPlayerRedeBuzzStore as store } from './favorites';
import { extractChannels, normalizeChannel, type Channel } from './channels';

const VIEW_ALL = '__all__';
const VIEW_FAVORITES = '__favorites__';
const VIEW_RECENT = '__recent__';
const RECENT_STORAGE_KEY = 'meuplayer.tv.recent-channels';
const MAX_RECENT_CHANNELS = 12;

function readRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.map(v => String(v || '').trim()).filter(Boolean).slice(0, MAX_RECENT_CHANNELS)
      : [];
  } catch {
    return [];
  }
}

function saveRecentId(id: string): string[] {
  const next = [id, ...readRecentIds().filter(item => item !== id)].slice(0, MAX_RECENT_CHANNELS);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage quota */
  }
  return next;
}

function formatChannelNum(index: number): string {
  return String(index + 1).padStart(3, '0');
}

function isTextInputElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type || 'text';
    return !['button', 'submit', 'checkbox', 'radio', 'reset', 'file'].includes(type);
  }
  return target.isContentEditable;
}

export function TvApp() {
  const initial = new URLSearchParams(location.search);
  const favoritesPage = location.pathname.includes('favoritos');
  const initialCategory = initial.get('category') || '';
  const initialFavoritesOnly = favoritesPage || initial.get('favorites') === '1';

  const [query, setQuery] = useState(initial.get('q') || '');
  const [categoryView, setCategoryView] = useState<string>(
    initialFavoritesOnly ? VIEW_FAVORITES : initialCategory || VIEW_ALL
  );
  const [favorites, setFavorites] = useState(() => new Set(store.list().map(c => c.id)));
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds());
  const [channels, setChannels] = useState<Channel[]>([]);
  const [active, setActive] = useState<Channel | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(() => !initial.get('canal'));
  const [hudVisible, setHudVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [failedLogos, setFailedLogos] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  const hudTimerRef = useRef<number | null>(null);
  const catColRef = useRef<HTMLDivElement | null>(null);
  const chColRef = useRef<HTMLDivElement | null>(null);

  const showHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    if (!drawerOpen && active) {
      hudTimerRef.current = window.setTimeout(() => {
        setHudVisible(false);
      }, 3500);
    }
  }, [drawerOpen, active]);

  useEffect(() => {
    showHud();
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    };
  }, [showHud]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const update = () => setFavorites(new Set(store.list().map(c => c.id)));
    window.addEventListener('meuplayer:rede-buzz-favorites-changed', update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener('meuplayer:rede-buzz-favorites-changed', update);
      window.removeEventListener('storage', update);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchJson<{ data?: unknown }>('/api/rede-buzz/channels', controller.signal)
      .then(payload => {
        const items = extractChannels(payload);
        setChannels(items);
        const requested = new URLSearchParams(location.search).get('canal');
        if (requested) {
          const found = items.find(c => c.id === requested) || null;
          if (found) {
            setActive(previous => previous || found);
            setRecentIds(saveRecentId(found.id));
            setDrawerOpen(false);
          }
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(err.message);
        const fallback = store
          .list()
          .map(c => normalizeChannel(c as unknown as Record<string, unknown>))
          .filter((c): c is Channel => c !== null);
        setChannels(fallback);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    const url = new URL(location.href);
    const params = {
      q: query,
      category:
        categoryView !== VIEW_ALL && categoryView !== VIEW_FAVORITES && categoryView !== VIEW_RECENT
          ? categoryView
          : '',
      favorites: categoryView === VIEW_FAVORITES ? '1' : '',
    };
    for (const [key, value] of Object.entries(params)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null, '', url);
  }, [query, categoryView]);

  const sortedChannels = useMemo(
    () => [...channels].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [channels]
  );

  const channelIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    sortedChannels.forEach((c, idx) => map.set(c.id, idx));
    return map;
  }, [sortedChannels]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ch of sortedChannels) {
      if (!ch.category) continue;
      counts.set(ch.category, (counts.get(ch.category) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'))
      .map(([name, count]) => ({ name, count }));
  }, [sortedChannels]);

  const recentChannels = useMemo(() => {
    const byId = new Map(sortedChannels.map(c => [c.id, c]));
    return recentIds.map(id => byId.get(id)).filter((c): c is Channel => Boolean(c));
  }, [sortedChannels, recentIds]);

  const visible = useMemo(() => {
    let base: Channel[];
    if (categoryView === VIEW_FAVORITES) {
      base = sortedChannels.filter(c => favorites.has(c.id));
    } else if (categoryView === VIEW_RECENT) {
      base = recentChannels;
    } else if (categoryView === VIEW_ALL) {
      base = sortedChannels;
    } else {
      base = sortedChannels.filter(c => c.category === categoryView);
    }
    if (!query.trim()) return base;
    return base.filter(c => matchesSearch(`${c.nome} ${c.id} ${c.category}`, query));
  }, [sortedChannels, recentChannels, categoryView, favorites, query]);

  const select = useCallback(
    async (channel: Channel, options?: { keepDrawerOpen?: boolean }) => {
      setError('');
      let resolved = channel;
      try {
        const payload = await fetchJson<{ data?: unknown }>(
          `/api/rede-buzz/source?id=${encodeURIComponent(channel.id)}`
        );
        const current = extractChannels(payload)[0];
        if (!current?.src) {
          throw new Error('O canal não informou um endereço de reprodução válido.');
        }
        resolved = { ...current, logo: current.logo || channel.logo };
      } catch (err) {
        if (!channel.src) {
          setError(err instanceof Error ? err.message : 'Não foi possível validar o endereço do canal.');
          return;
        }
        setError('Não foi possível atualizar o endereço; usando o último endereço validado da lista.');
      }

      setActive(resolved);
      setRecentIds(saveRecentId(resolved.id));
      if (!options?.keepDrawerOpen) {
        setDrawerOpen(false);
      }
      const url = new URL(location.href);
      url.searchParams.set('canal', resolved.id);
      history.replaceState(null, '', url);
      showHud();
    },
    [showHud]
  );

  const selectAdjacent = useCallback(
    (delta: number) => {
      const pool = visible.length > 0 ? visible : sortedChannels;
      if (pool.length === 0) return;
      const currentIdx = active ? pool.findIndex(c => c.id === active.id) : -1;
      const nextIdx =
        currentIdx === -1
          ? delta >= 0
            ? 0
            : pool.length - 1
          : (currentIdx + delta + pool.length) % pool.length;
      void select(pool[nextIdx], { keepDrawerOpen: false });
    },
    [visible, sortedChannels, active, select]
  );

  useEffect(() => {
    window.meuPlayerSelectAdjacentChannel = selectAdjacent;
    return () => {
      delete window.meuPlayerSelectAdjacentChannel;
    };
  }, [selectAdjacent]);

  const focusChannelColumn = useCallback(() => {
    const col = chColRef.current;
    if (!col) return;
    const target =
      (col.querySelector('.tv-ch-item.is-active .tv-ch-item__main') as HTMLElement | null) ||
      (col.querySelector('.tv-ch-item__main') as HTMLElement | null);
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }, []);

  const focusCategoryColumn = useCallback(() => {
    const col = catColRef.current;
    if (!col) return;
    const target =
      (col.querySelector('.tv-cat-btn.is-active') as HTMLElement | null) ||
      (col.querySelector('.tv-cat-btn') as HTMLElement | null);
    target?.focus();
    target?.scrollIntoView({ block: 'nearest' });
  }, []);

  const openDrawerAndFocus = useCallback(() => {
    setDrawerOpen(true);
    window.setTimeout(() => focusChannelColumn(), 40);
  }, [focusChannelColumn]);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (isTextInputElement(event.target)) {
          (event.target as HTMLElement).blur();
        }
        if (drawerOpen && active) {
          event.preventDefault();
          event.stopPropagation();
          setDrawerOpen(false);
          showHud();
        }
        return;
      }

      if (isTextInputElement(event.target)) return;

      if (!drawerOpen) {
        if (
          event.key === 'ArrowLeft' ||
          event.key === 'Enter' ||
          event.key === ' ' ||
          event.key === 'g' ||
          event.key === 'G' ||
          event.key === 'm' ||
          event.key === 'M'
        ) {
          event.preventDefault();
          event.stopPropagation();
          openDrawerAndFocus();
          return;
        }
        if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'ChannelUp') {
          event.preventDefault();
          event.stopPropagation();
          selectAdjacent(-1);
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'PageDown' || event.key === 'ChannelDown') {
          event.preventDefault();
          event.stopPropagation();
          selectAdjacent(1);
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          showHud();
          return;
        }
        if (event.key === 'f' || event.key === 'F') {
          event.preventDefault();
          event.stopPropagation();
          toggleFullscreen();
        }
        return;
      }

      // Drawer is open: column-aware D-pad navigation
      const activeEl = document.activeElement as HTMLElement | null;
      const inCat = Boolean(activeEl && catColRef.current?.contains(activeEl));
      const inCh = Boolean(activeEl && chColRef.current?.contains(activeEl));

      if (event.key === 'Backspace' && active) {
        event.preventDefault();
        event.stopPropagation();
        setDrawerOpen(false);
        showHud();
        return;
      }

      if (inCat && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const items = Array.from(
          catColRef.current?.querySelectorAll<HTMLButtonElement>('.tv-cat-btn') || []
        );
        const idx = items.indexOf(activeEl as HTMLButtonElement);
        if (idx !== -1 && items.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          const next = items[(idx + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
          next.focus();
          next.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if (inCat && event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        focusChannelColumn();
        return;
      }

      if (inCh && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        const items = Array.from(
          chColRef.current?.querySelectorAll<HTMLButtonElement>('.tv-ch-item__main') || []
        );
        const idx = items.indexOf(activeEl as HTMLButtonElement);
        if (idx !== -1 && items.length > 0) {
          event.preventDefault();
          event.stopPropagation();
          const next = items[(idx + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
          next.focus();
          next.scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      if (inCh && event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        focusCategoryColumn();
        return;
      }

      if (inCh && event.key === 'ArrowRight' && active) {
        event.preventDefault();
        event.stopPropagation();
        setDrawerOpen(false);
        showHud();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    drawerOpen,
    active,
    selectAdjacent,
    openDrawerAndFocus,
    focusChannelColumn,
    focusCategoryColumn,
    showHud,
    toggleFullscreen,
  ]);

  const markLogoFailed = (url: string) => {
    setFailedLogos(prev => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const renderChannelThumb = (channel: Channel) => {
    if (channel.logo && !failedLogos.has(channel.logo)) {
      return (
        <span className="tv-ch-badge tv-ch-badge--img" aria-hidden="true">
          <img
            src={channel.logo}
            alt=""
            loading="lazy"
            onError={() => markLogoFailed(channel.logo!)}
          />
        </span>
      );
    }
    return (
      <span className="tv-ch-badge" aria-hidden="true">
        {channel.nome.slice(0, 2).toUpperCase()}
      </span>
    );
  };

  const activeNumber = active ? formatChannelNum(channelIndexMap.get(active.id) ?? 0) : '';
  const activeIsFavorite = active ? favorites.has(active.id) : false;

  return (
    <main className="tv-cinema" onMouseMove={showHud}>
      {/* Player em tela cheia */}
      <section className="tv-stage-full" aria-label="Player TV ao vivo">
        {active ? (
          <iframe
            key={active.id}
            src={active.src}
            title={`Assistir ${active.nome}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : (
          <div className="tv-screen__empty tv-screen__empty--cinema">
            <span aria-hidden="true">▷</span>
            <h2>
              Seu próximo canal
              <br />
              está aqui.
            </h2>
            <p>Escolha uma categoria e um canal no menu lateral ao lado.</p>
          </div>
        )}
      </section>

      {/* Gatilho na borda esquerda quando drawer está recolhido */}
      {!drawerOpen && (
        <button
          type="button"
          className="tv-edge-trigger"
          aria-label="Abrir guia de canais"
          onMouseEnter={openDrawerAndFocus}
          onClick={openDrawerAndFocus}
        />
      )}

      {/* HUD superior flutuante (quando drawer fechado) */}
      {!drawerOpen && (
        <header className={'tv-hud-top' + (hudVisible ? ' is-visible' : '')}>
          <button type="button" className="tv-hud-pill tv-hud-pill--accent" onClick={openDrawerAndFocus}>
            <span aria-hidden="true">☰</span>
            <span>Canais</span>
          </button>
          {active && (
            <div className="tv-hud-pill">
              <span className="live-dot live-dot--inline" aria-hidden="true" />
              <strong>{active.nome}</strong>
            </div>
          )}
          <a className="tv-hud-pill" href="/">
            ← Início
          </a>
        </header>
      )}

      {/* OSD inferior flutuante (quando drawer fechado e canal ativo) */}
      {!drawerOpen && active && (
        <footer className={'tv-osd' + (hudVisible ? ' is-visible' : '')} aria-label="Informações do canal">
          <div className="tv-osd__info">
            <span className="tv-osd__num">{activeNumber}</span>
            {renderChannelThumb(active)}
            <div className="tv-osd__titles">
              <div className="tv-osd__title-row">
                <strong>{active.nome}</strong>
                <span className="tv-live-badge">AO VIVO</span>
              </div>
              <small>{active.category || 'TV ao vivo'}</small>
            </div>
          </div>
          <div className="tv-osd__actions">
            <button
              type="button"
              className="tv-osd__btn"
              title="Canal anterior (Seta Cima)"
              onClick={() => selectAdjacent(-1)}
            >
              ↑ Anterior
            </button>
            <button
              type="button"
              className="tv-osd__btn"
              title="Próximo canal (Seta Baixo)"
              onClick={() => selectAdjacent(1)}
            >
              ↓ Próximo
            </button>
            <button
              type="button"
              className={'tv-osd__btn' + (activeIsFavorite ? ' is-selected' : '')}
              aria-pressed={activeIsFavorite}
              title={activeIsFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
              onClick={() => store.toggle(active)}
            >
              {activeIsFavorite ? '★ Favorito' : '☆ Favoritar'}
            </button>
            <button
              type="button"
              className="tv-osd__btn"
              title="Abrir guia de canais (OK / Esquerda)"
              onClick={openDrawerAndFocus}
            >
              ☰ Guia
            </button>
            <button
              type="button"
              className="tv-osd__btn"
              title="Tela cheia (F)"
              onClick={toggleFullscreen}
            >
              {isFullscreen ? '⛶ Sair' : '⛶ Tela cheia'}
            </button>
            <a
              className="tv-osd__btn"
              href={active.src}
              target="_blank"
              rel="noopener noreferrer"
              title="Abrir player em nova janela"
            >
              ↗
            </a>
          </div>
        </footer>
      )}

      {/* Backdrop para fechar o drawer ao clicar no vídeo */}
      <div
        className={'tv-drawer-backdrop' + (drawerOpen && active ? ' is-open' : '')}
        aria-hidden={!drawerOpen}
        onClick={() => {
          if (active) {
            setDrawerOpen(false);
            showHud();
          }
        }}
      />

      {/* Menu lateral flutuante em 2 colunas: Categorias + Canais */}
      <aside className={'tv-drawer' + (drawerOpen ? ' is-open' : '')} aria-label="Guia de canais">
        <div className="tv-drawer__top">
          <div className="tv-drawer__header">
            <div className="tv-drawer__brand">
              <h1>
                TV ao vivo
                <span className="live-dot" aria-hidden="true" />
              </h1>
              <span className="tv-drawer__count">
                {loading ? 'Carregando…' : `${visible.length} de ${sortedChannels.length} canais`}
              </span>
            </div>
            <div className="tv-drawer__nav-links">
              <a className="tv-mini-link" href="/">
                ← Início
              </a>
              <a className="tv-mini-link" href="/vod">
                VOD
              </a>
              {active && (
                <button
                  type="button"
                  className="tv-mini-link tv-mini-link--close"
                  aria-label="Fechar guia de canais"
                  onClick={() => {
                    setDrawerOpen(false);
                    showHud();
                  }}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="tv-drawer__search-row">
            <input
              type="search"
              className="tv-drawer__search"
              aria-label="Buscar canal"
              placeholder="Buscar canal por nome ou categoria..."
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="tv-mini-link"
                onClick={() => setQuery('')}
              >
                Limpar
              </button>
            )}
          </div>

          {error && (
            <div className="tv-drawer__error" role="alert">
              <span>{error}</span>
              <button type="button" className="tv-mini-link" onClick={() => setAttempt(v => v + 1)}>
                Tentar novamente
              </button>
            </div>
          )}
        </div>

        <div className="tv-drawer__columns">
          {/* Coluna 1: Categorias */}
          <div ref={catColRef} className="tv-cat-col" role="tablist" aria-label="Categorias">
            <button
              type="button"
              role="tab"
              aria-selected={categoryView === VIEW_ALL}
              className={'tv-cat-btn' + (categoryView === VIEW_ALL ? ' is-active' : '')}
              onClick={() => setCategoryView(VIEW_ALL)}
            >
              <span>Todos os canais</span>
              <small>{sortedChannels.length}</small>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={categoryView === VIEW_FAVORITES}
              className={'tv-cat-btn' + (categoryView === VIEW_FAVORITES ? ' is-active' : '')}
              onClick={() => setCategoryView(VIEW_FAVORITES)}
            >
              <span>★ Favoritos</span>
              <small>{favorites.size}</small>
            </button>

            {recentChannels.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={categoryView === VIEW_RECENT}
                className={'tv-cat-btn' + (categoryView === VIEW_RECENT ? ' is-active' : '')}
                onClick={() => setCategoryView(VIEW_RECENT)}
              >
                <span>◷ Recentes</span>
                <small>{recentChannels.length}</small>
              </button>
            )}

            <div className="tv-cat-divider" aria-hidden="true" />

            {categories.map(cat => (
              <button
                key={cat.name}
                type="button"
                role="tab"
                aria-selected={categoryView === cat.name}
                className={'tv-cat-btn' + (categoryView === cat.name ? ' is-active' : '')}
                onClick={() => setCategoryView(cat.name)}
              >
                <span>{cat.name}</span>
                <small>{cat.count}</small>
              </button>
            ))}
          </div>

          {/* Coluna 2: Canais */}
          <div ref={chColRef} className="tv-ch-col" role="listbox" aria-label="Canais">
            {!loading && visible.length === 0 && (
              <div className="module-empty">
                <h2>Nenhum canal encontrado</h2>
                <p>Experimente outra categoria ou limpe a busca.</p>
              </div>
            )}

            {visible.map(channel => {
              const isPlaying = active?.id === channel.id;
              const isFav = favorites.has(channel.id);
              const chNumber = formatChannelNum(channelIndexMap.get(channel.id) ?? 0);
              return (
                <div key={channel.id} className={'tv-ch-item' + (isPlaying ? ' is-active' : '')}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isPlaying}
                    className="tv-ch-item__main"
                    onClick={() => select(channel)}
                  >
                    <span className="tv-ch-num">{chNumber}</span>
                    {renderChannelThumb(channel)}
                    <span className="tv-ch-meta">
                      <strong>{channel.nome}</strong>
                      <small>{channel.category || 'TV ao vivo'}</small>
                    </span>
                    {isPlaying && <span className="tv-live-badge">NO AR</span>}
                  </button>
                  <button
                    type="button"
                    className="tv-ch-fav"
                    aria-label={`${isFav ? 'Remover' : 'Adicionar'} ${channel.nome} ${isFav ? 'dos' : 'aos'} favoritos`}
                    aria-pressed={isFav}
                    onClick={() => store.toggle(channel)}
                  >
                    {isFav ? '★' : '☆'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="tv-drawer__hint">
          <span>D-Pad: ←/→ troca coluna · ↑/↓ navega · OK assiste · Voltar fecha guia</span>
        </div>
      </aside>
    </main>
  );
}
