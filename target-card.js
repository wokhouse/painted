import { paintColor } from './engine.js';

export function colorCard(card,hex) {
  const luminance=paintColor(hex).luminance+.05;
  card.style.backgroundColor=hex;
  card.style.color=luminance/.05>=1.05/luminance ? '#000' : '#fff';
}
