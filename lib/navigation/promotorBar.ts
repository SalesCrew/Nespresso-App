// When the promotor shell hides its bottom bar (and the Eddie button).
//
// An open chat and a running training are full screen. Both leave a flag in
// localStorage, and that flag survives closing the app or leaving with the
// phone's back button. So a flag only counts on the page it belongs to:
// anywhere else it is a leftover and must never hide the navigation.

export const CHAT_PATH = "/promotors/chat";
export const TRAINING_PATH = "/promotors/schulungen-videos";
const CHAT_FLAG = "isInChatMode";
const TRAINING_FLAGS = ["showVideoPlayer", "showPDFReader", "showQuiz"];

type ReadFlag = (key: string) => string | null;

export function readFullScreenFlags(read: ReadFlag): { chat: boolean; training: boolean } {
  return {
    chat: read(CHAT_FLAG) === "true",
    training: TRAINING_FLAGS.some((key) => read(key) === "true"),
  };
}

export function isFullScreenView(pathname: string | null, flags: { chat: boolean; training: boolean }): boolean {
  if (pathname === CHAT_PATH) return flags.chat;
  if (pathname === TRAINING_PATH) return flags.training;
  return false;
}
