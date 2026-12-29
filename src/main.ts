const root = document.querySelector<HTMLElement>('#app');

if (root) {
  const heading = document.createElement('h1');
  heading.textContent = 'Reading list';
  root.replaceChildren(heading);
}
