export function colorCard(card,hex,day=null) {
  card.style.backgroundColor=hex;
  card.setAttribute('aria-label',day ? `Daily target color, ${day} UTC` : 'Free Play target color');
}
