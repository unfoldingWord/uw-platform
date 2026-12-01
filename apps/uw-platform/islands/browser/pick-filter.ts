function matches(choice: Element, words: string): boolean {
  return (choice.textContent ?? '').toLowerCase().includes(words);
}

function filterChoices(input: HTMLInputElement): void {
  const words = input.value.trim().toLowerCase();
  const pick = input.closest('[data-pick]');
  if (pick === null) return;
  for (const choice of pick.querySelectorAll('[data-pick-choice]')) {
    choice.toggleAttribute('hidden', words !== '' && !matches(choice, words));
  }
}

export function wirePickFilter(document: Document): void {
  document.addEventListener('input', (event) => {
    const target = event.target as Element | null;
    if (target?.matches('input[data-pick-filter]') === true) {
      filterChoices(target as HTMLInputElement);
    }
  });
}
