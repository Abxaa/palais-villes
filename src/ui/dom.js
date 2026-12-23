// Deux raccourcis pour construire l'interface en JavaScript. Le texte passe
// toujours par textContent : un nom de lieu ne peut pas injecter de HTML.

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(label, onClick, className = 'btn btn-small', title = '') {
  const b = el('button', className, label);
  b.type = 'button';
  if (title) {
    b.title = title;
    b.setAttribute('aria-label', title);
  }
  b.addEventListener('click', onClick);
  return b;
}
