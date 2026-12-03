// Full-page capture by scrolling and stitching. Needs only activeTab + scripting.

const MAX_HEIGHT_PX = 30000; // Chromium canvases fail above about 32k pixels.
const CAPTURE_GAP_MS = 550; // captureVisibleTab allows two calls per second.

function planSlices(total, view) {
  const slices = [];
  for (let done = 0; done < total; done += view) {
    const scrollY = Math.max(0, Math.min(done, total - view));
    slices.push({ scrollY, skip: done - scrollY, height: Math.min(view, total - done) });
  }
  return slices;
}

function isCapturable(url) {
  return /^(https?|file):/.test(url || '') && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url);
}

function fileName(url, date) {
  const two = (n) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  const host = new URL(url).hostname || 'dosya';
  return `sayfa_${host}_${day}_${time}.png`;
}

// ── functions injected into the page ───────────────────────────────────────

function pagePrepare() {
  const style = document.createElement('style');
  style.id = 'gtab-capture-style';
  style.textContent = 'html{scroll-behavior:auto!important}::-webkit-scrollbar{display:none!important}';
  document.documentElement.appendChild(style);
  const root = document.scrollingElement || document.documentElement;
  return { total: root.scrollHeight, view: window.innerHeight, width: window.innerWidth, x: window.scrollX, y: window.scrollY };
}

function pageScroll(y, hideFloating) {
  if (hideFloating) {
    // Fixed and sticky elements would repeat in every slice.
    for (const el of document.querySelectorAll('body *')) {
      const position = getComputedStyle(el).position;
      if ((position !== 'fixed' && position !== 'sticky') || el.dataset.gtabStyle !== undefined) continue;
      el.dataset.gtabStyle = el.getAttribute('style') || '';
      if (position === 'fixed') el.style.setProperty('visibility', 'hidden', 'important');
      else el.style.setProperty('position', 'relative', 'important'), el.style.setProperty('top', 'auto', 'important');
    }
  }
  window.scrollTo(window.scrollX, y);
}

function pageRestore(x, y) {
  document.getElementById('gtab-capture-style')?.remove();
  for (const el of document.querySelectorAll('[data-gtab-style]')) {
    el.setAttribute('style', el.dataset.gtabStyle);
    delete el.dataset.gtabStyle;
  }
  window.scrollTo(x, y);
}

async function pageDeliver(dataUrl, name) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = name;
  link.click();
  try {
    const blob = await (await fetch(dataUrl)).blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    // http pages have no clipboard API, and a strict CSP can block fetch of data URLs.
    return false;
  }
}

// ── service worker ─────────────────────────────────────────────────────────

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function inPage(tabId, func, args = []) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result?.result;
}

async function toDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${btoa(binary)}`;
}

async function stitch(tab) {
  const page = await inPage(tab.id, pagePrepare);
  let canvas, context, scale, drawn = 0;
  try {
    for (const [index, slice] of planSlices(page.total, page.view).entries()) {
      if (canvas && drawn >= canvas.height) break;
      await inPage(tab.id, pageScroll, [slice.scrollY, index > 0]);
      await wait(CAPTURE_GAP_MS);
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      if (active?.id !== tab.id) throw new Error('Sekme değişti, çekim durduruldu.');
      const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
      if (!canvas) {
        scale = bitmap.width / page.width;
        canvas = new OffscreenCanvas(bitmap.width, Math.min(Math.round(page.total * scale), MAX_HEIGHT_PX));
        context = canvas.getContext('2d');
      }
      const height = Math.round(slice.height * scale);
      context.drawImage(bitmap, 0, Math.round(slice.skip * scale), bitmap.width, height, 0, drawn, bitmap.width, height);
      drawn += height;
    }
  } finally {
    await inPage(tab.id, pageRestore, [page.x, page.y]);
  }
  return toDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

let capturing = false;

async function badge(text, color) {
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({ text });
}

async function captureFullPage() {
  if (capturing) return;
  capturing = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!isCapturable(tab?.url)) throw new Error('Bu sayfa çekilemez.');
    await badge('…', '#4f46e5');
    const dataUrl = await stitch(tab);
    const copied = await inPage(tab.id, pageDeliver, [dataUrl, fileName(tab.url, new Date())]);
    await badge(copied ? '✓' : '⇩', copied ? '#16a34a' : '#d97706');
  } catch (error) {
    console.error('GTab capture:', error);
    await badge('!', '#dc2626');
  } finally {
    capturing = false;
    await wait(3000);
    await chrome.action.setBadgeText({ text: '' });
  }
}
