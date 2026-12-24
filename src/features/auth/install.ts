/** Putting the app on a phone's Home Screen. Android browsers may offer a one-tap prompt; iPhones never do. */
export type Phone = 'ios' | 'android';
interface PromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let offer: PromptEvent | null = null;
/** The browser may offer it once, early, so this is listened for as soon as the app loads. */
export function listenForInstall(win: Pick<Window, 'addEventListener'> = window): void {
  win.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as PromptEvent; });
}
export const canAskToInstall = () => offer !== null;
export async function askToInstall(): Promise<boolean> {
  const o = offer; offer = null; // a prompt works once
  if (!o) return false;
  await o.prompt();
  return (await o.userChoice).outcome === 'accepted';
}

/** The kind of phone or tablet this is, or null on a computer. */
export function phoneKind(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): Phone | null {
  const ua = nav.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios'; // iPads call themselves Macs
  return /Android/.test(ua) ? 'android' : null;
}
export const installed = () => window.matchMedia?.('(display-mode: standalone)').matches === true || (navigator as { standalone?: boolean }).standalone === true;
