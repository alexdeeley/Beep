import { GameEngine } from './GameEngine';
for (const e of ['gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(e, x => x.preventDefault(), { passive: false });
const stage = document.getElementById('stage') as HTMLCanvasElement;
stage.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
(window as unknown as { ORBITAL: GameEngine }).ORBITAL = new GameEngine(stage);
