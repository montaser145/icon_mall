// A question typed on the home page. It is taken once, so going back never asks it again.
let question = '';
export function askAgent(text: string) {
  if (!text.trim()) return;
  question = text.trim();
  location.hash = 'v-agent';
}
export function takeQuestion() {
  const q = question;
  question = '';
  return q;
}
