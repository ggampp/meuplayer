import { matchesSearch } from '../../shared/lib/search';

export interface Channel {
  id: string;
  nome: string;
  src: string;
  category: string;
  logo?: string;
}

const TRUSTED_EMBED_HOSTS = ['rde.lat', 'rde.buzz', 'rdse.lat', 'rdse.site', 'rdse.lol', 'rdembed.online'];

export function isSafeHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export function isTrustedEmbedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === 'https:' && !url.username && !url.password &&
      (TRUSTED_EMBED_HOSTS.includes(host) ||
        host.endsWith('.rdse.lat') ||
        host.endsWith('.rdse.site') ||
        host.endsWith('.rdse.lol') ||
        host.endsWith('.rdembed.online'));
  } catch { return false; }
}

export function normalizeChannel(item: Record<string, unknown>): Channel | null {
  if (item.is_active === false || [item.category, item.category_id, item.categoryId].some(v => String(v || '').toLowerCase() === 'adulto')) return null;
  const id = String(item.id || '').trim();
  if (!id) return null;
  const src = String(item.embed_url || item.src || '');
  if (src && !isTrustedEmbedUrl(src)) return null;
  const rawLogo = String(item.logo_url || item.logo || '').trim();
  const logo = rawLogo && isSafeHttpsUrl(rawLogo) ? rawLogo : undefined;
  return { id, nome: String(item.name || item.nome || id), src, category: String(item.category || ''), ...(logo ? { logo } : {}) };
}

export function extractChannels(payload: { success?: boolean; data?: unknown }): Channel[] {
  if (payload.success === false) throw new Error('A origem dos canais está indisponível.');
  const data = payload.data as { channels?: unknown[] } | unknown[];
  const items = Array.isArray(data) ? data : Array.isArray(data?.channels) ? data.channels : data && typeof data === 'object' ? [data] : [];
  return items.map(item => normalizeChannel(item as Record<string, unknown>)).filter((item): item is Channel => item !== null);
}

export function filterChannels(channels: Channel[], query: string, category: string, favoritesOnly: boolean, favorites: Set<string>, order: string): Channel[] {
  return channels.filter(channel => (!category || channel.category === category)
    && (!favoritesOnly || favorites.has(channel.id))
    && matchesSearch(`${channel.nome} ${channel.id} ${channel.category}`, query))
    .sort((a, b) => (order === 'desc' ? -1 : 1) * a.nome.localeCompare(b.nome, 'pt-BR'));
}
