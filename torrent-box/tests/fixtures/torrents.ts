import { encode } from '../../lib/bencode';

const pieces = Buffer.from('abcdefghijklmnopqrst');
const b = (s: string) => Buffer.from(s);

/** A single-file torrent. Its info-hash was computed independently (Python hashlib over the hand-written bencoding). */
export const SINGLE = {
  hash: 'd2059251b50df1d97635547add26ac03bc637eaf',
  buf: encode({ announce: b('http://tracker.example/announce'), info: { length: 5, name: b('hello.txt'), 'piece length': 16384, pieces } }),
};
export const MULTI = {
  hash: '07b2d4da3870244ff5707897418280df29ed1793',
  buf: encode({
    info: {
      files: [{ length: 100, path: [b('a'), b('b.txt')] }, { length: 250, path: [b('c.bin')] }],
      name: b('myset'), 'piece length': 16384, pieces,
    },
  }),
};
