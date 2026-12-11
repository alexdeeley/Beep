import { afterEach, describe, expect, it } from 'vitest';
import { QbitClient, QbitError } from '@/lib/qbittorrent';
import { MockQbit } from '../helpers/mock-qbit';
import { MAGNET } from '../helpers/env';

let mock: MockQbit | undefined;
afterEach(async () => { await mock?.stop().catch(() => {}); mock = undefined; });

const start = async (apiVersion = '2.11.2') => {
  mock = await new MockQbit({ downloadsDir: '/tmp/unused-downloads', apiVersion, metadataMs: 0 }).start();
  const client = new QbitClient({ baseUrl: mock.url, username: 'admin', password: mock.opts.password });
  return { mock, client };
};
const calls = (m: MockQbit) => m.calls.map((c) => c.path.replace('/api/v2', ''));

describe('QbitClient', () => {
  it('logs in, keeps the session, and only lists torrents in its own category', async () => {
    const { mock, client } = await start();
    await client.addMagnet(MAGNET(), '/tmp/unused-downloads/torrentbox');
    mock.torrents.set('f'.repeat(40), { ...[...mock.torrents.values()][0]!, hash: 'f'.repeat(40), category: 'other', name: 'not mine' });
    const list = await client.list();
    expect(list.map((t) => t.category)).toEqual(['torrentbox']);
    await client.list();
    expect(mock.loginCount).toBe(1);
    expect(await client.get('f'.repeat(40))).toBeNull(); // someone else's torrent is invisible
  });

  it('logs in again once when the engine answers 403, then carries on', async () => {
    const { mock, client } = await start();
    await client.list();
    mock.forceNextRequestsForbidden = 1;
    await expect(client.list()).resolves.toEqual([]);
    expect(mock.loginCount).toBe(2);
  });

  it('serialises concurrent logins', async () => {
    const { mock, client } = await start();
    await Promise.all([client.list(), client.list(), client.list(), client.list()]);
    expect(mock.loginCount).toBe(1);
  });

  it('reports a wrong engine password as ENGINE_AUTH', async () => {
    const { mock } = await start();
    const bad = new QbitClient({ baseUrl: mock.url, username: 'admin', password: 'wrong' });
    await expect(bad.list()).rejects.toMatchObject({ code: 'ENGINE_AUTH' });
  });

  it('reports an unreachable engine as ENGINE_OFFLINE', async () => {
    const { mock, client } = await start();
    await client.list();
    await mock.stop();
    await expect(client.list()).rejects.toMatchObject({ code: 'ENGINE_OFFLINE' });
    await expect(client.list()).rejects.toBeInstanceOf(QbitError);
  });

  it('times out slow engines', async () => {
    const { mock } = await start();
    const slow = new QbitClient({ baseUrl: mock.url, username: 'admin', password: mock.opts.password, timeoutMs: 50, fetchImpl: (url, init) => new Promise((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))); void url; }) });
    await expect(slow.list()).rejects.toMatchObject({ code: 'ENGINE_OFFLINE' });
  });

  it('qBittorrent 5.x: pause and resume use /torrents/stop and /torrents/start', async () => {
    const { mock, client } = await start('2.11.2');
    await client.addMagnet(MAGNET(), '/x');
    await client.pause(MAGNET().slice(20, 60));
    await client.resume(MAGNET().slice(20, 60));
    expect(calls(mock)).toContain('/torrents/stop');
    expect(calls(mock)).toContain('/torrents/start');
    expect(calls(mock)).not.toContain('/torrents/pause');
  });

  it('qBittorrent 4.x: pause and resume use /torrents/pause and /torrents/resume', async () => {
    const { mock, client } = await start('2.8.3');
    await client.addMagnet(MAGNET(), '/x');
    const hash = MAGNET().slice(20, 60);
    await client.pause(hash);
    expect((await client.get(hash))?.state).toBe('pausedDL');
    await client.resume(hash);
    expect(calls(mock)).toContain('/torrents/pause');
    expect(calls(mock)).toContain('/torrents/resume');
    expect(calls(mock)).not.toContain('/torrents/stop');
  });

  it('removes a torrent together with its files', async () => {
    const { mock, client } = await start();
    await client.addMagnet(MAGNET(), '/x');
    await client.remove(MAGNET().slice(20, 60));
    expect(mock.torrents.size).toBe(0);
  });

  it('turns "Fails." from an add into a clear error (for example a duplicate)', async () => {
    const { client } = await start();
    await client.addMagnet(MAGNET(), '/x');
    await expect(client.addMagnet(MAGNET(), '/x')).rejects.toMatchObject({ code: 'ENGINE_REJECTED' });
  });
});
