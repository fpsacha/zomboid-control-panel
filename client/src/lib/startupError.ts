// Shown instead of a blank page when not even the English texts could be
// downloaded, so this one screen cannot be translated.
export function showStartupError(root: HTMLElement): void {
  const box = document.createElement('main')
  box.setAttribute('role', 'alert')
  box.lang = 'en'
  box.dir = 'ltr'
  box.className = 'flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-4 text-center text-foreground'
  const title = document.createElement('h1')
  title.className = 'text-lg font-semibold'
  title.textContent = 'The panel could not finish loading'
  const hint = document.createElement('p')
  hint.className = 'max-w-md text-sm text-muted-foreground'
  hint.textContent = 'Check that the panel is running and that you are connected, then try again.'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'min-h-10 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90'
  retry.textContent = 'Try again'
  retry.addEventListener('click', () => window.location.reload())
  box.append(title, hint, retry)
  root.replaceChildren(box)
}
