/**
 * `experimental_throttle` for every useChat surface.
 *
 * Without it every stream chunk is its own synchronous React render. Models
 * that stream tool input in tiny pieces (GPT-6.1 Terra: ~700 chunks for one
 * update_dashboard call) deliver them in bursts; batching updates every 50 ms
 * keeps text streaming smooth and the render count bounded.
 *
 * The throttle does not keep a burst under React's nested-update limit
 * (error #185, "Maximum update depth exceeded", after which useChat aborts
 * the reply): once a render takes longer than the window, as with a long
 * restored transcript, every chunk renders straight away again. What keeps
 * it under is that no effect running on every chunk sets state that is
 * already current (see the autosave effect in app/builder/page.tsx).
 */
export const CHAT_UI_THROTTLE_MS = 50;

/**
 * Opening of the message the builder sends on the user's behalf when the
 * dashboard preview reports a broken panel. The model reads it as feedback;
 * the chat shows it as a status row, not as something the user typed.
 */
export const PREVIEW_REPAIR_PREFIX = "[SYSTEM: The dashboard preview reported a problem.";
