import { chooseBotMove } from './game.js';

self.onmessage = ({ data }) => {
  self.postMessage({ id: data.id, move: chooseBotMove(data.game, Math.random, data.level) });
};
