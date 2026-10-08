import { OutlineAnalyzer } from '../src/content/outline/analyzer';
import { ScrollTracker } from '../src/content/scroll/tracker';
import { UIShell } from '../src/content/ui/shell';
import { TranscriptTracker } from '../src/content/youtube/tracker';

type FixtureKind = 'generated' | 'native' | 'mixed' | 'chinese' | 'special' | 'prefix';
const results: Array<{ name: string; pass: boolean; error?: string }> = [];
const checks: Array<{ name: string; run: () => void | Promise<void> }> = [];

declare global {
  interface Window {
    pageNavTestResults: Promise<typeof results>;
    pageNavReducedMotionResults: () => Promise<typeof results>;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fixture(kind: FixtureKind = 'generated', windowScroll = false): HTMLElement {
  document.body.replaceChildren();
  window.scrollTo(0, 0);
  const root = document.createElement('main');
  if (!windowScroll) root.style.cssText = 'height:400px;overflow:auto;position:relative';
  for (let index = 0; index < 12; index++) {
    const section = document.createElement('section');
    section.style.height = '500px';
    const heading = document.createElement('h2');
    heading.textContent = kind === 'chinese' ? '重复的中文标题' : `Section ${index}`;
    if (kind === 'native' || (kind === 'mixed' && index % 2 === 0)) heading.id = `native-${index}`;
    if (kind === 'special') heading.id = `原生:标题.${index}`;
    if (kind === 'prefix') heading.id = `pn-heading-site-owned-${index}`;
    const paragraph = document.createElement('p');
    paragraph.textContent = 'Body content '.repeat(80);
    section.append(heading, paragraph);
    root.append(section);
  }
  document.body.append(root);
  return root;
}

function check(name: string, run: () => void | Promise<void>): void {
  checks.push({ name, run });
}

async function waitFor(condition: () => boolean, message: string, timeout = 8000, requiredFrames = 3): Promise<void> {
  const deadline = performance.now() + timeout;
  let stableFrames = 0;
  while (performance.now() < deadline) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    stableFrames = condition() ? stableFrames + 1 : 0;
    if (stableFrames >= requiredFrames) return;
  }
  throw new Error(message);
}

for (const kind of ['generated', 'native', 'mixed', 'chinese', 'special', 'prefix'] as const) {
  check(`${kind}: targets resolve, navigation works, rescans preserve IDs`, () => {
    const root = fixture(kind);
    const originalIds = Array.from(root.querySelectorAll('h2'), heading => heading.id);
    const analyzer = new OutlineAnalyzer();
    const analysis = analyzer.analyze();
    assert(analysis.items.length === 12, 'All headings should be extracted');
    assert(analysis.items.every(item => document.getElementById(item.anchorId) === item.element), 'Anchor must resolve to its own heading');
    assert(new Set(analysis.items.map(item => item.anchorId)).size === 12, 'Anchors must be unique');
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      root.scrollTop = root.scrollHeight;
      for (const index of [1, 4, 8]) {
        tracker.scrollToAnchor(analysis.items[index].anchorId, false);
        assert(root.scrollTop === index * 500 - 96, `Wrong scroll position for heading ${index}`);
      }
    } finally { tracker.destroy(); }
    const rescanned = analyzer.analyze();
    assert(JSON.stringify(analysis.items.map(item => item.anchorId)) === JSON.stringify(rescanned.items.map(item => item.anchorId)), 'Rescan must preserve anchors');
    Array.from(root.querySelectorAll('h2')).forEach((heading, index) => {
      if (!originalIds[index]) return;
      assert(heading.id === originalIds[index], 'Site-owned ID must not change');
      assert(!heading.hasAttribute('data-pagenav-generated-anchor'), 'Site-owned ID must not be marked for cleanup');
    });
  });
}

check('generated anchors still avoid IDs occupied by unrelated elements', () => {
  fixture();
  const analyzer = new OutlineAnalyzer();
  const occupiedId = analyzer.analyze().items[4].anchorId;
  fixture();
  const other = document.createElement('div');
  other.id = occupiedId;
  document.body.prepend(other);
  const item = analyzer.analyze().items[4];
  assert(item.anchorId !== occupiedId && document.getElementById(item.anchorId) === item.element, 'Generated anchor must avoid occupied ID');
  assert(other.id === occupiedId, 'Unrelated element must be untouched');
});

check('native anchors work with window scrolling', () => {
  fixture('native', true);
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    assert(window.scrollY === 1904, 'Window must scroll to the heading');
  } finally { tracker.destroy(); }
});

check('appending content and rescanning preserves valid targets', () => {
  const root = fixture('mixed');
  const analyzer = new OutlineAnalyzer();
  analyzer.analyze();
  const section = root.lastElementChild!.cloneNode(true) as HTMLElement;
  const heading = section.querySelector('h2')!;
  heading.removeAttribute('id');
  heading.removeAttribute('data-pagenav-generated-anchor');
  heading.textContent = 'New answer';
  root.append(section);
  const analysis = analyzer.analyze();
  assert(analysis.items.length === 13 && analysis.items.every(item => document.getElementById(item.anchorId) === item.element), 'All targets must resolve after append');
});

check('tracker resolves replacement DOM nodes with unchanged native IDs', () => {
  fixture('native');
  const analyzer = new OutlineAnalyzer();
  const analysis = analyzer.analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    const root = fixture('native');
    analyzer.analyze();
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    assert(root.scrollTop === 1904, 'Tracker must resolve the new live heading');
  } finally { tracker.destroy(); }
});

check('smooth scrolling retains its behavior and target arguments', () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  let requested: ScrollToOptions | undefined;
  root.scrollTo = ((options: ScrollToOptions) => { requested = options; }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    assert(requested?.behavior === 'smooth' && requested.top === 1904, 'Smooth option and offset must be preserved');
  } finally { tracker.destroy(); }
});

check('duplicate native IDs never redirect an item to a different heading', () => {
  const root = fixture('native');
  root.querySelectorAll('h2')[4].id = 'native-1';
  const item = new OutlineAnalyzer().analyze().items[4];
  const resolved = document.getElementById(item.anchorId);
  // Duplicate-ID navigation remains unsupported; do not turn a no-op into a wrong jump.
  assert(resolved === null || resolved === item.element, 'Must not reuse another heading\'s ID');
});

for (const reverse of [false, true]) {
  for (const smooth of [false, true]) {
    check(`${reverse ? 'reverse' : 'normal'}: ${smooth ? 'smooth' : 'immediate'} clicks land on live headings`, async () => {
      const root = fixture('native');
      root.style.display = 'flex';
      root.style.flexDirection = reverse ? 'column-reverse' : 'column';
      const content = document.createElement('div');
      content.style.flex = 'none';
      content.append(...Array.from(root.children));
      root.append(content);
      const analysis = new OutlineAnalyzer().analyze();
      const tracker = new ScrollTracker();
      tracker.init(analysis.items, analysis);
      try {
        for (const start of [0, reverse ? -2500 : 2500, reverse ? -5600 : 5600]) {
          root.scrollTo({ top: start, behavior: 'instant' });
          for (const index of [1, 4, 8]) {
            tracker.scrollToAnchor(analysis.items[index].anchorId, smooth);
            await waitFor(() => Math.abs(analysis.items[index].element!.getBoundingClientRect().top - root.getBoundingClientRect().top - 96) < 1,
              `Heading ${index} missed: scrollTop=${root.scrollTop}`);
            assert(tracker.getCurrentIndex() === index, 'Clicked heading must remain selected');
            assert(window.scrollY === 0 && root.scrollLeft === 0, 'Other scroll axes and ancestors must stay unchanged');
          }
        }
      } finally { tracker.destroy(); }
    });
  }
}

check('disabled smooth scrolling overrides host CSS without changing styles', () => {
  const root = fixture('native');
  root.style.scrollBehavior = 'smooth';
  const before = root.getAttribute('style');
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    assert(root.scrollTop === 1904, 'Disabled animation must land immediately even with host CSS smooth');
    assert(root.getAttribute('style') === before, 'Host inline styles must be untouched');
  } finally { tracker.destroy(); }
});

check('visible boundary headings do not trigger repeated correction writes', async () => {
  const root = fixture('native');
  (root.lastElementChild as HTMLElement).style.height = '30px';
  const analysis = new OutlineAnalyzer().analyze();
  let writes = 0;
  const scroll = root.scrollTo.bind(root);
  root.scrollTo = ((options: ScrollToOptions) => { writes++; scroll(options); }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    for (const index of [11, 0]) {
      writes = 0;
      tracker.scrollToAnchor(analysis.items[index].anchorId, true);
      const expected = index === 0 ? 0 : root.scrollHeight - root.clientHeight;
      await waitFor(() => Math.abs(root.scrollTop - expected) < 1, 'Boundary must be reached');
      const arrived = performance.now();
      await waitFor(() => performance.now() - arrived >= 350, 'Observe stable boundary without extra writes');
      assert(tracker.getCurrentIndex() === index, 'Readable boundary heading must stay selected');
      assert(writes === 1, `Boundary must not be corrected repeatedly: ${writes} writes`);
    }
  } finally { tracker.destroy(); }
});

check('an ineffective correction stops and restores the actual chapter', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  let writes = 0;
  const scroll = root.scrollTo.bind(root);
  // Simulate a host that redirects every request to its own endpoint.
  root.scrollTo = ((options: ScrollToOptions) => {
    writes++;
    scroll({ ...options, top: root.scrollHeight });
  }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    await waitFor(() => tracker.getCurrentIndex() === 11, 'Failed navigation must not retain the requested chapter');
    assert(writes <= 2, `Unchanged error must stop repeat writes: ${writes}`);
  } finally { tracker.destroy(); }
});

check('a missing navigation target clears stale highlighting and destroyed trackers stay silent', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  let highlight: string | null = null;
  let notifications = 0;
  const tracker = new ScrollTracker(item => { highlight = item?.anchorId ?? null; notifications++; });
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    root.replaceChildren();
    await waitFor(() => highlight === null, 'Missing targets must clear the claimed selection');
    tracker.destroy();
    const before = notifications;
    tracker.updateCurrentPosition();
    assert(notifications === before, 'A delayed runtime update after destroy must be inert');
  } finally { tracker.destroy(); }
});

check('panel scrolling and text editing do not cancel body navigation', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  const ui = new UIShell();
  ui.init();
  ui.renderPanel('Outline', '<li class="pn-outline-item" data-anchor="native-4">Section 4</li>');
  const panel = document.getElementById('pn-container')!.shadowRoot!.querySelector('.pn-panel-content')!;
  const editor = document.createElement('textarea');
  document.body.append(editor);
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    await waitFor(() => root.scrollTop > 1 && root.scrollTop < 1850, 'Animation must start', 8000, 1);
    panel.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true, composed: true }));
    editor.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    await waitFor(() => root.scrollTop > 1000, 'Animation must continue');
    assert(tracker.getCurrentIndex() === 4, 'Independent panel/editor input must preserve navigation selection');
    await waitFor(() => Math.abs(root.scrollTop - 1904) < 1, 'Navigation must still land');
  } finally { tracker.destroy(); ui.destroy(); }
});

check('latest click wins and manual body input stops subsequent corrections', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  let writes = 0;
  const scroll = root.scrollTo.bind(root);
  root.scrollTo = ((options: ScrollToOptions) => { writes++; scroll(options); }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[8].anchorId, true);
    tracker.scrollToAnchor(analysis.items[1].anchorId, false);
    await waitFor(() => root.scrollTop === 404, 'Latest click must determine the landing');
    assert(tracker.getCurrentIndex() === 1 && writes === 2, 'Old task must not override the newer click');
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    root.dispatchEvent(new WheelEvent('wheel', { deltaY: 50, bubbles: true }));
    (analysis.items[4].element as HTMLElement).style.marginTop = '200px';
    await waitFor(() => Math.abs(root.scrollTop - 1904) < 1, 'Native animation can finish without extension correction');
    assert(Number(writes) === 3, 'Cancelled navigation must not write another scroll command');
  } finally { tracker.destroy(); }
});

check('rescans do not replenish a stalled navigation deadline', async () => {
  const root = fixture('native');
  const analyzer = new OutlineAnalyzer();
  const analysis = analyzer.analyze();
  const tracker = new ScrollTracker();
  // Browser/host refuses to move: verify a pending task cannot be extended forever.
  root.scrollTo = (() => {}) as typeof root.scrollTo;
  tracker.init(analysis.items, analysis);
  tracker.scrollToAnchor(analysis.items[4].anchorId, true);
  const rescan = window.setInterval(() => {
    root.querySelectorAll('h2')[11].textContent = `Updated ${performance.now()}`;
    const next = analyzer.analyze();
    tracker.init(next.items, next);
  }, 150);
  try {
    await waitFor(() => tracker.getCurrentIndex() === 0, 'A stalled task must expire despite continuous rescans', 6500);
  } finally { clearInterval(rescan); tracker.destroy(); }
});

check('panel controls and transcript seeking remain independent of body navigation', async () => {
  fixture('native');
  const ui = new UIShell();
  ui.init();
  ui.createTrigger();
  ui.renderPanel('Outline', '<li class="pn-outline-item" data-anchor="chapter">Chapter</li>');
  let downloads = 0;
  let shares = 0;
  let clicked = '';
  ui.setDownloadClickHandler(() => { downloads++; });
  ui.setShareButtonClickHandler(() => { shares++; });
  ui.setOutlineClickHandler(anchor => { clicked = anchor; });
  const shadow = document.getElementById('pn-container')!.shadowRoot!;
  try {
    ui.expand();
    (shadow.querySelector('.pn-outline-item') as HTMLElement).click();
    (shadow.querySelector('.pn-panel-download') as HTMLElement).click();
    (shadow.querySelector('.pn-panel-notebooklm') as HTMLElement).click();
    (shadow.querySelector('.pn-panel-pin') as HTMLElement).click();
    assert(clicked === 'chapter' && downloads === 1 && shares === 1, 'Panel controls must dispatch their own actions');
    const video = document.createElement('video');
    document.body.append(video);
    const analysis = new OutlineAnalyzer().analyze();
    const bodyTracker = new ScrollTracker(item => ui.setActiveItem(item?.anchorId ?? ''));
    bodyTracker.init(analysis.items, analysis);
    const transcript = new TranscriptTracker(item => ui.setActiveItem(item?.anchorId ?? ''));
    const item = { ...analysis.items[0], anchorId: 'chapter', startTime: 10, endTime: 20 };
    transcript.init([item]);
    try {
      transcript.seekToAnchor('chapter');
      assert(video.currentTime === 10 && shadow.querySelector('.pn-outline-item.active'), 'Transcript seek and highlight must still work');
      bodyTracker.destroy();
      bodyTracker.updateCurrentPosition();
      assert(shadow.querySelector('.pn-outline-item.active'), 'Destroyed body tracker must not overwrite transcript UI');
    } finally { transcript.destroy(); }
  } finally { ui.destroy(); }
});

window.pageNavReducedMotionResults = async () => {
  const root = fixture('native');
  root.style.scrollBehavior = 'smooth';
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    assert(matchMedia('(prefers-reduced-motion: reduce)').matches, 'Browser must emulate reduced motion');
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    assert(root.scrollTop === 1904, 'Reduced-motion preference must override requested and CSS smooth scrolling');
    return [{ name: 'reduced motion: navigation lands immediately', pass: true }];
  } catch (error) {
    return [{ name: 'reduced motion: navigation lands immediately', pass: false, error: String(error) }];
  } finally { tracker.destroy(); }
};

check('immediate redirected navigation reports the actual chapter', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  const scroll = root.scrollTo.bind(root);
  root.scrollTo = ((options: ScrollToOptions) => scroll({ ...options, top: root.scrollHeight })) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, false);
    await waitFor(() => tracker.getCurrentIndex() === 11, 'Immediate failures must not keep a false selection');
  } finally { tracker.destroy(); }
});

check('non-finite geometry never sends a scroll command', async () => {
  for (const windowScroll of [false, true]) {
    const root = fixture('native', windowScroll);
    const analysis = new OutlineAnalyzer().analyze();
    const element = analysis.items[4].element!;
    const rect = element.getBoundingClientRect();
    element.getBoundingClientRect = () => new DOMRect(rect.x, NaN, rect.width, rect.height);
    let writes = 0;
    const originalWindowScroll = window.scrollTo;
    if (windowScroll) window.scrollTo = (() => { writes++; }) as typeof window.scrollTo;
    else root.scrollTo = (() => { writes++; }) as typeof root.scrollTo;
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      tracker.scrollToAnchor(analysis.items[4].anchorId, false);
      await waitFor(() => tracker.getCurrentIndex() === 0, 'Invalid geometry must restore actual position');
      assert(writes === 0, 'NaN must not be normalized into a wrong endpoint request');
    } finally { tracker.destroy(); window.scrollTo = originalWindowScroll; }
  }
});

check('layout changes during a CSS-smooth correction still reach the target', async () => {
  const root = fixture('native');
  root.style.scrollBehavior = 'smooth';
  const before = root.getAttribute('style');
  const analyzer = new OutlineAnalyzer();
  const analysis = analyzer.analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    await waitFor(() => root.scrollTop > 0 && root.scrollTop < 1850, 'Animation must begin', 8000, 1);
    (root.firstElementChild as HTMLElement).style.height = '800px';
    const rescanned = analyzer.analyze();
    tracker.init(rescanned.items, rescanned);
    await waitFor(() => Math.abs(analysis.items[4].element!.getBoundingClientRect().top - root.getBoundingClientRect().top - 96) < 1,
      'A changed layout must receive a fresh correction');
    assert(tracker.getCurrentIndex() === 4 && root.getAttribute('style') === before, 'Rescan must preserve selection and host styles');
  } finally { tracker.destroy(); }
});

check('replacement scroll roots during navigation are rebound to live nodes', async () => {
  const root = fixture('native');
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    await waitFor(() => root.scrollTop > 0 && root.scrollTop < 1850, 'Animation must begin', 8000, 1);
    const replacement = root.cloneNode(true) as HTMLElement;
    root.replaceWith(replacement);
    await waitFor(() => Math.abs(replacement.scrollTop - 1904) < 1, 'Navigation must target the replacement root');
    assert(tracker.getCurrentIndex() === 4, 'Replacement must preserve the clicked chapter');
  } finally { tracker.destroy(); }
});

check('navigation preserves horizontal and outer scroll positions', async () => {
  const root = fixture('native');
  root.style.width = '600px';
  for (const section of Array.from(root.children)) (section as HTMLElement).style.width = '1200px';
  const outer = document.createElement('div');
  outer.style.cssText = 'height:450px;overflow:auto';
  const spacer = document.createElement('div');
  spacer.style.height = '200px';
  root.replaceWith(outer);
  outer.append(spacer, root, spacer.cloneNode());
  outer.scrollTop = 100;
  root.scrollLeft = 80;
  const analysis = new OutlineAnalyzer().analyze();
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[4].anchorId, true);
    await waitFor(() => Math.abs(root.scrollTop - 1904) < 1, 'Inner heading must be reached');
    assert(root.scrollLeft === 80 && outer.scrollTop === 100 && window.scrollY === 0, 'Navigation must not move independent axes or outer roots');
  } finally { tracker.destroy(); }
});

for (const input of ['wheel', 'touchmove'] as const) {
  check(`${input} chained from a sidebar restores window chapter tracking`, async () => {
    fixture('native', true);
    const analysis = new OutlineAnalyzer().analyze();
    const sidebar = document.createElement('aside');
    sidebar.style.cssText = 'position:fixed;right:0;top:100px;width:180px;height:120px;overflow:auto';
    const content = document.createElement('div');
    content.style.height = '600px';
    sidebar.append(content);
    document.body.append(sidebar);
    sidebar.scrollTop = sidebar.scrollHeight;
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      tracker.scrollToAnchor(analysis.items[4].anchorId, false);
      const arrived = performance.now();
      await waitFor(() => performance.now() - arrived >= 150, 'Instant navigation must settle');
      sidebar.dispatchEvent(input === 'wheel'
        ? new WheelEvent('wheel', { deltaY: 800, bubbles: true })
        : new Event('touchmove', { bubbles: true }));
      // Model the browser's default scroll chaining after the inner region hits
      // its boundary. A native Chrome wheel replay also covers this interaction.
      window.scrollBy({ top: 800, behavior: 'instant' });
      await waitFor(() => tracker.getCurrentIndex() === 5,
        'Body movement must release the old clicked selection');
      assert(window.scrollY === 2704, 'The extension must preserve the user scroll position');
    } finally { tracker.destroy(); }
  });
}

for (const rescan of [false, true]) {
  check(`query routes cancel instant navigation ${rescan ? 'with' : 'without'} a rescan`, async () => {
    const originalUrl = window.location.href;
    history.replaceState({}, '', '/test.html?document=old');
    const root = fixture('native');
    root.style.overflowAnchor = 'none';
    const analyzer = new OutlineAnalyzer();
    const analysis = analyzer.analyze();
    let writes = 0;
    const scroll = root.scrollTo.bind(root);
    root.scrollTo = ((options: ScrollToOptions) => { writes++; scroll(options); }) as typeof root.scrollTo;
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      tracker.scrollToAnchor(analysis.items[4].anchorId, false);
      history.pushState({}, '', '/test.html?document=new');
      const pad = document.createElement('div');
      pad.style.height = '400px';
      root.prepend(pad);
      if (rescan) {
        const next = analyzer.analyze();
        tracker.init(next.items, next);
      }
      const changed = performance.now();
      await waitFor(() => performance.now() - changed >= 300, 'Observe the route transition');
      assert(writes === 1 && root.scrollTop === 1904,
        'An old task must not issue a correction into the new document');
      assert(tracker.getCurrentIndex() === 3, 'The new document must show its actual chapter');
      tracker.scrollToAnchor(analysis.items[4].anchorId, false);
      assert(Number(root.scrollTop) === 2304 && Number(writes) === 2,
        'Fresh navigation on the new document must remain available');
    } finally { tracker.destroy(); history.replaceState({}, '', originalUrl); }
  });
}

for (const route of ['pathname', 'query'] as const) {
  check(`${route} routes clear completed selections without reinitialization`, async () => {
    const originalUrl = window.location.href;
    history.replaceState({}, '', '/test.html?document=old');
    const root = fixture('native');
    const analysis = new OutlineAnalyzer().analyze();
    const tracker = new ScrollTracker();
    tracker.init(analysis.items, analysis);
    try {
      tracker.scrollToAnchor(analysis.items[4].anchorId, false);
      const arrived = performance.now();
      await waitFor(() => performance.now() - arrived >= 150, 'The selection must be completed');
      history.pushState({}, '', route === 'pathname' ? '/new-document?document=old' : '/test.html?document=new');
      root.scrollTop = 0;
      tracker.updateCurrentPosition();
      assert(tracker.getCurrentIndex() === 0,
        'An unchanged outline signature must not retain a selection from another route');
    } finally { tracker.destroy(); history.replaceState({}, '', originalUrl); }
  });
}

check('hash updates preserve a completed readable boundary selection', async () => {
  const originalUrl = window.location.href;
  const root = fixture('native');
  (root.lastElementChild as HTMLElement).style.height = '30px';
  const analyzer = new OutlineAnalyzer();
  const analysis = analyzer.analyze();
  let writes = 0;
  const scroll = root.scrollTo.bind(root);
  root.scrollTo = ((options: ScrollToOptions) => { writes++; scroll(options); }) as typeof root.scrollTo;
  const tracker = new ScrollTracker();
  tracker.init(analysis.items, analysis);
  try {
    tracker.scrollToAnchor(analysis.items[11].anchorId, false);
    const arrived = performance.now();
    await waitFor(() => performance.now() - arrived >= 250, 'The boundary selection must settle');
    history.replaceState({}, '', `${window.location.pathname}${window.location.search}#section`);
    const next = analyzer.analyze();
    tracker.init(next.items, next);
    tracker.updateCurrentPosition();
    assert(tracker.getCurrentIndex() === 11 && writes === 1,
      'Hash-only updates must retain the selection without another scroll write');
  } finally { tracker.destroy(); history.replaceState({}, '', originalUrl); }
});

window.pageNavTestResults = (async () => {
  for (const { name, run } of checks) {
    try {
      await run();
      results.push({ name, pass: true });
    } catch (error) {
      results.push({ name, pass: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  document.body.replaceChildren();
  return results;
})();
