// Intro em React: o panda e depois cada palavra sobem de baixo, saem do desfoque e chegam nítidos no lugar
(function () {
  const { createElement: h, useEffect, useState } = React;
  const WORDS = ['DH', 'Navegador'];
  const START = 0.1; // segundos até o panda começar
  const STAGGER = 0.16; // segundos entre um elemento e outro
  const HOLD = 1100; // tempo parado depois que a última palavra chega (ms)

  function Intro({ onDone }) {
    const [phase, setPhase] = useState('shown'); // shown -> leave
    useEffect(() => {
      const done = (START + WORDS.length * STAGGER) * 1000 + 900 + HOLD;
      const timers = [
        setTimeout(() => setPhase('leave'), done),
        setTimeout(onDone, done + 600),
      ];
      return () => timers.forEach(clearTimeout);
    }, []);
    const delay = (i) => ({ animationDelay: `${START + i * STAGGER}s` });
    return h('div', { className: 'intro ' + phase },
      h('div', { className: 'intro-stack' },
        h('span', { className: 'intro-word intro-logo', style: delay(0), 'aria-hidden': true }),
        h('div', { className: 'intro-line' },
          WORDS.map((w, i) => h('span', { key: i, className: 'intro-word', style: delay(i + 1) }, w)))));
  }

  window.playIntro = (done) => {
    const host = document.getElementById('intro');
    const root = ReactDOM.createRoot(host);
    root.render(h(Intro, { onDone: () => { root.unmount(); host.remove(); done(); } }));
  };
})();
