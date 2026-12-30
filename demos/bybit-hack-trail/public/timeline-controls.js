import { element } from "./dom.js";

const stepMs = 350;

// Play, the scrubber and the key events. They share one position: an index
// into the model's stops. The page learns of every move through onMove.
export function initControls({ play, range, time, events, onMove }) {
  let model;
  let index = 0;
  let timer;

  function pause() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "Play";
  }

  function goTo(next) {
    index = next;
    const { stops } = model;
    range.value = String(index);
    range.setAttribute("aria-valuetext", stops[index].label);
    time.textContent = stops[index].label;
    const reached = model.events.filter((event) => event.stop <= index);
    model.events.forEach((event, at) => {
      const item = events.children[at];
      item.classList.toggle("reached", reached.includes(event));
      const button = item.firstElementChild;
      if (event === reached.at(-1)) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    onMove(stops[index]);
  }

  play.addEventListener("click", () => {
    if (timer) return pause();
    if (index >= model.stops.length - 1) goTo(0);
    play.textContent = "Pause";
    timer = setInterval(() => {
      goTo(index + 1);
      if (index >= model.stops.length - 1) pause();
    }, stepMs);
  });
  range.addEventListener("input", () => {
    pause();
    goTo(Number(range.value));
  });

  return {
    // A new run opens on its end state, so the whole story is visible.
    show(next) {
      pause();
      model = next;
      range.max = String(model.stops.length - 1);
      events.replaceChildren(
        ...model.events.map((event) => {
          const item = element("li");
          const button = element("button");
          button.type = "button";
          button.append(
            element("strong", event.name),
            element(
              "span",
              [event.day, event.when].filter(Boolean).join(" · "),
            ),
          );
          button.addEventListener("click", () => {
            pause();
            goTo(event.stop);
          });
          item.append(button);
          return item;
        }),
      );
      goTo(model.stops.length - 1);
    },
  };
}
