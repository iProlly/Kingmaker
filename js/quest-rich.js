import { getDownloadURL, ref } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-storage.js";

// Shared by the question editor, student answers and teacher image enhancement.
// All prose is inserted as text; only explicit HTTPS image URLs become images.
export function isChoiceQuestion(type) { return type === "mcq" || type === "multi"; }
export function validChoiceIndices(indices, count) {
  return Array.isArray(indices) && indices.length > 0 && indices.length <= count
    && new Set(indices).size === indices.length
    && indices.every(index => Number.isInteger(index) && index >= 0 && index < count);
}
const imagePattern = /!\[([^\]\n]*)\]\((https:\/\/[^\s<>()]+)\)/g;
function picture(token, description, source) {
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid image URL");
    const image = document.createElement("img");
    image.className = "quest-inline-image";
    image.alt = description || "Question image";
    image.src = url.href;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => {
      const fallback = document.createElement("span");
      fallback.className = "quest-image-error";
      fallback.textContent = `Image unavailable: ${image.alt}`;
      image.replaceWith(fallback);
    }, { once: true });
    return image;
  } catch { return document.createTextNode(token); }
}
export function richText(target, source) {
  target.replaceChildren();
  source = typeof source === "string" ? source : "";
  // Math tokens are consumed whole so TeX commands and stars remain intact.
  const tokens = /(!\[[^\]\n]*\]\(https:\/\/[^\s<>()]+\)|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\\begin\{equation\*?\}[\s\S]*?\\end\{equation\*?\}|\*\*[\s\S]+?\*\*|\*[^*\n]+?\*)/g;
  let start = 0;
  for (const match of source.matchAll(tokens)) {
    target.append(document.createTextNode(source.slice(start, match.index)));
    const token = match[0];
    if (token.startsWith("![")) {
      const image = [...token.matchAll(imagePattern)][0];
      target.append(image ? picture(token, image[1], image[2]) : document.createTextNode(token));
    } else if (token.startsWith("**") || token.startsWith("*")) {
      const bold = token.startsWith("**");
      const element = document.createElement(bold ? "strong" : "em");
      richText(element, token.slice(bold ? 2 : 1, bold ? -2 : -1));
      target.append(element);
    } else {
      const span = document.createElement("span");
      const displayMode = !token.startsWith("\\(");
      const tex = token.startsWith("\\begin")
        ? token.replace(/^\\begin\{equation\*?\}/, "").replace(/\\end\{equation\*?\}$/, "") : token.slice(2, -2);
      if (window.katex) {
        try { window.katex.render(tex, span, { displayMode, throwOnError: true, trust: false, maxExpand: 1000, maxSize: 20 }); }
        catch { span.textContent = token; span.className = "quest-math-error"; span.title = "Check this LaTeX expression."; }
      } else { span.textContent = token; }
      target.append(span);
    }
    start = match.index + token.length;
  }
  target.append(document.createTextNode(source.slice(start)));
}

// Existing student-record.js is not replaced. Upgrade image placeholders it
// renders as text, including newly opened/re-rendered teacher review dialogs.
export function enhanceRecordImages(root) {
  if (!root) return;
  let queued = false;
  const observer = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; upgrade(); });
  });
  function upgrade() {
    observer.disconnect();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const text of nodes) {
      if (text.parentElement?.closest("textarea, input, button, script, style, .katex, .quest-image-error")) continue;
      const matches = [...text.data.matchAll(imagePattern)];
      if (!matches.length) continue;
      const fragment = document.createDocumentFragment();
      let offset = 0;
      for (const match of matches) {
        fragment.append(document.createTextNode(text.data.slice(offset, match.index)), picture(match[0], match[1], match[2]));
        offset = match.index + match[0].length;
      }
      fragment.append(document.createTextNode(text.data.slice(offset)));
      text.replaceWith(fragment);
    }
    observer.observe(root, { childList: true, characterData: true, subtree: true });
  }
  upgrade();
  return () => observer.disconnect();
}


// Answer attachments use separate immutable Storage objects, not image URLs in Firestore.
export const MAX_ANSWER_IMAGES = 3;
export const MAX_ANSWER_IMAGE_BYTES = 10 * 1024 * 1024;
export const ANSWER_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const answerImageIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function answerImageIds(ids) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(id => typeof id === "string" && answerImageIdPattern.test(id)))].slice(0, MAX_ANSWER_IMAGES);
}
export function answerImagePath(userId, questionId, imageId) {
  if (!userId || !questionId || userId.includes("/") || questionId.includes("/") || !answerImageIdPattern.test(imageId)) {
    throw new Error("Invalid answer image path");
  }
  return `daily-quest-answer-images/${userId}/${questionId}/${imageId}`;
}
export function appendAnswerImages(target, storage, userId, questionId, ids) {
  const validIds = answerImageIds(ids);
  if (!validIds.length) return;
  const gallery = document.createElement("div");
  gallery.className = "quest-answer-attachments";
  validIds.forEach((id, index) => {
    const figure = document.createElement("div");
    figure.className = "quest-answer-attachment";
    const status = document.createElement("p");
    status.className = "field-hint";
    status.setAttribute("role", "status");
    status.textContent = `Loading picture ${index + 1}…`;
    figure.append(status);
    gallery.append(figure);
    const load = async () => {
      status.textContent = `Loading picture ${index + 1}…`;
      try {
        const url = await getDownloadURL(ref(storage, answerImagePath(userId, questionId, id)));
        if (!figure.isConnected) return;
        const image = document.createElement("img");
        image.className = "quest-answer-image";
        image.alt = `Answer picture ${index + 1}`;
        image.decoding = "async";
        image.referrerPolicy = "no-referrer";
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.setAttribute("aria-label", `Open answer picture ${index + 1} at full size`);
        link.append(image);
        const caption = document.createElement("span");
        caption.className = "field-hint";
        caption.textContent = "Open full size";
        link.append(caption);
        image.addEventListener("error", showError, { once: true });
        figure.replaceChildren(link);
        image.src = url;
      } catch { showError(); }
    };
    function showError() {
      status.textContent = `Picture ${index + 1} could not load.`;
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "button button-outline quest-answer-image-action";
      retry.textContent = "Retry picture";
      retry.addEventListener("click", () => { figure.replaceChildren(status); load(); });
      figure.replaceChildren(status, retry);
    }
    // Defer until the caller has appended the answer card to its document.
    queueMicrotask(load);
  });
  target.append(gallery);
}
