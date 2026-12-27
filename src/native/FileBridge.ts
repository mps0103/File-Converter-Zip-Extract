import {NativeEventEmitter, NativeModules} from 'react-native';

export type PickedFile = {
  uri: string;
  name: string;
  size: number;
  mime: string;
};

export type SavedFile = {
  uri: string;
  path: string;
  name: string;
  mime: string;
};

export type PdfText = {
  pageCount: number;
  pagesWithText: number;
  pages: string[];
};

export type ArchiveResult = {
  files: SavedFile[];
  folder: string;
};

export type ArchiveProgress = {stage: string; done: number; total: number};

/**
 * A page that has been drawn, as a file uri into the app's cache.
 *
 * It used to be base64. A page crossing the bridge as text meant the same picture
 * existed four times over at that moment — the bitmap, the PNG bytes, the base64
 * string a third longer again, and the copy React Native decoded to show it — and
 * the string stayed in JavaScript for as long as the page was on screen. A file
 * costs one decoded copy, and that copy is the only one Android can reclaim.
 */
export type RenderedPage = {uri: string; width: number; height: number};

export type ArchiveEntryInfo = {name: string; size: number};

type PdfToolsBridgeType = {
  /**
   * Lays each picture onto its own A4 page, in the order given, and saves the PDF
   * into Downloads. Pictures are sampled down on the native side: a page can only
   * show so much, and a batch of camera photos at full size is hundreds of
   * megabytes of bitmap.
   */
  imagesToPdf(uris: string[], baseName: string): Promise<SavedFile>;
  /**
   * Opens Google Play services' document scanner and saves what comes back.
   * Rejects with code 'cancelled' if the user backs out, which is not an error.
   */
  scanToPdf(baseName: string): Promise<SavedFile>;
};

/**
 * What every PDF edit resolves with. `folder` is "" when the result is a single
 * file straight in Downloads.
 */
export type PdfEditResult = {
  files: SavedFile[];
  folder: string;
  bytesBefore?: number;
  bytesAfter?: number;
  /** Pictures re-saved by compress, or characters read by make-searchable. */
  count?: number;
  /** Make searchable: pages where nothing was recognised. */
  emptyPages?: number;
};

type PdfEditBridgeType = {
  merge(uris: string[], baseName: string): Promise<PdfEditResult>;
  split(
    uri: string,
    password: string,
    mode: string,
    every: number,
    ranges: string,
    baseName: string,
  ): Promise<PdfEditResult>;
  deletePages(uri: string, password: string, ranges: string, baseName: string): Promise<PdfEditResult>;
  rotate(
    uri: string,
    password: string,
    degrees: number,
    ranges: string,
    baseName: string,
  ): Promise<PdfEditResult>;
  pageNumbers(
    uri: string,
    password: string,
    position: string,
    start: number,
    baseName: string,
  ): Promise<PdfEditResult>;
  watermark(
    uri: string,
    password: string,
    text: string,
    opacityPercent: number,
    diagonal: boolean,
    baseName: string,
  ): Promise<PdfEditResult>;
  protect(
    uri: string,
    password: string,
    newPassword: string,
    allowPrint: boolean,
    allowCopy: boolean,
    baseName: string,
  ): Promise<PdfEditResult>;
  unlock(uri: string, password: string, baseName: string): Promise<PdfEditResult>;
  compress(uri: string, password: string, level: string, baseName: string): Promise<PdfEditResult>;
  toImages(
    uri: string,
    password: string,
    format: string,
    dpi: number,
    baseName: string,
  ): Promise<PdfEditResult>;
  extractImages(uri: string, password: string, baseName: string): Promise<PdfEditResult>;
  makeSearchable(uri: string, password: string, baseName: string): Promise<PdfEditResult>;
};

/** Every native job that edits files resolves with this: the files made and where. */
export type EditResult = PdfEditResult;

type ImageEditBridgeType = {
  /**
   * Runs one job on every picture, in order, saving each into Downloads. The opts
   * are the engine's own — format, quality, maxEdge, width, height, scale, rotate,
   * flipH, flipV, grayscale, aspect, anchor, dpi, dpiOnly, suffix and folder.
   */
  process(uris: string[], opts: Record<string, string | number | boolean>): Promise<EditResult>;
  /** Reads the text of every picture into one .txt in Downloads. */
  recognizeText(uris: string[], baseName: string): Promise<EditResult>;
  /** A picture's size as it is seen, with its EXIF turn applied. */
  dimensions(uri: string): Promise<{width: number; height: number}>;
};

type MediaEditBridgeType = {
  /**
   * Edits one video, or joins several, into an MP4 in Downloads. The opts are the
   * engine's own — startMs, endMs, maxHeight, videoBitrate, rotate, mute, mergeWidth,
   * mergeHeight, baseName and suffix.
   */
  video(uris: string[], opts: Record<string, string | number | boolean>): Promise<EditResult>;
  /**
   * Edits one audio file or the sound of a video, or joins several, into MP3, M4A,
   * AAC or WAV in Downloads. The opts are the engine's own — format, bitrate,
   * startMs, endMs, volume, fadeInMs, fadeOutMs, baseName and suffix.
   */
  audio(uris: string[], opts: Record<string, string | number | boolean>): Promise<EditResult>;
  /** Length, picture size, bit rate and tracks of a media file. Writes nothing. */
  probe(uri: string): Promise<{
    durationMs: number;
    width: number;
    height: number;
    bitrate: number;
    hasVideo: boolean;
    hasAudio: boolean;
  }>;
  /** The loudness of a sound along its length as `bars` values from 0 to 1. Writes nothing. */
  waveform(uri: string, bars: number): Promise<number[]>;
  cancel(): void;
};

type AudioPreviewBridgeType = {
  /** Gets a sound ready to play and answers with its length in ms. Rejects if it cannot be played. */
  load(uri: string): Promise<number>;
  /** Fades and volume for the preview, so it sounds like what the tool will write. */
  setEffects(gain: number, fadeInMs: number, fadeOutMs: number, loop: boolean): void;
  /** Plays fromMs to toMs and stops there (0 for toMs plays to the end). */
  play(fromMs: number, toMs: number): void;
  pause(): void;
  seekTo(ms: number): void;
  /** Pauses and goes back to the start of the part. */
  stop(): void;
  /** Lets go of the player. Call when the screen goes away. */
  release(): void;
};

/** What the app can write. RAR is deliberately absent — the format is proprietary
 *  and the bundled decoder only reads. */
export type ArchiveFormat = 'zip' | '7z' | 'tar' | 'tar.gz' | 'tar.bz2' | 'tar.xz';

export type SniffedFormat =
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'zip'
  | '7z'
  | 'rar'
  | 'gz'
  | 'bz2'
  | 'xz'
  | 'tar'
  | 'text'
  | 'unknown';

type Bridge = {
  pickFile(mimeTypes: string[]): Promise<PickedFile>;
  /** The same picker, allowing several files at once. */
  pickFiles(mimeTypes: string[]): Promise<PickedFile[]>;
  /** Metadata for a uri handed over by an "Open with" intent. */
  describeUri(uri: string): Promise<PickedFile>;
  /**
   * Takes a copy of a handed-over file and describes the copy, so it can still be
   * opened after the sending app's temporary permission has lapsed. Falls back to
   * describing the original when it is too large to be worth duplicating.
   */
  keepIncoming(uri: string): Promise<PickedFile>;
  /**
   * What the file actually is, read from its first bytes. Used when the name and
   * the MIME type are both uninformative, which is common for a file handed over
   * by another app.
   */
  sniffFormat(uri: string): Promise<SniffedFormat>;
  readBase64(uri: string): Promise<string>;
  saveToDownloads(base64: string, fileName: string, mime: string): Promise<SavedFile>;
  /** password is '' for an ordinary PDF and the key for a locked one. */
  extractPdfText(uri: string, password: string): Promise<PdfText>;
  /**
   * Page image for the viewer, drawn by the framework's PdfRenderer into a cache
   * file. targetWidth is in pixels and is clamped natively to 1600.
   */
  renderPdfPage(
    uri: string,
    index: number,
    targetWidth: number,
    password: string,
  ): Promise<RenderedPage>;
  pdfPageCount(uri: string, password: string): Promise<number>;
  /** Throws away the drawn pages. Called when the viewer closes. */
  clearPdfPageCache(): Promise<boolean>;
  openFile(uri: string, mime: string): Promise<boolean>;
  shareFile(uri: string, mime: string): Promise<boolean>;
};

type ArchiveBridgeType = {
  extract(uri: string, password: string): Promise<ArchiveResult>;
  /** Table of contents only — nothing is written to Downloads. */
  listEntries(uri: string, password: string): Promise<ArchiveEntryInfo[]>;
  /**
   * Packs the given files into one archive in Downloads.
   * @param password only a zip can carry one; pass '' for none.
   */
  createArchive(
    uris: string[],
    format: ArchiveFormat,
    password: string,
    baseName: string,
  ): Promise<SavedFile>;
};

const missing = () => {
  throw new Error('The converter engine is not linked. Rebuild the app.');
};

/**
 * True in a debug build of the app, false in anything Play could ship.
 *
 * Deliberately not __DEV__: that only means the JavaScript came from Metro, and a
 * debug APK built to run without Metro has a production bundle inside it. Gating
 * the developer settings on __DEV__ hid them from the one build they exist for.
 */
export const IS_DEBUG_BUILD: boolean =
  (NativeModules.FileBridge as {debugBuild?: boolean} | undefined)?.debugBuild === true;

export const FileBridge: Bridge =
  (NativeModules.FileBridge as Bridge) ?? new Proxy({} as Bridge, {get: () => missing});

export const PdfToolsBridge: PdfToolsBridgeType =
  (NativeModules.PdfTools as PdfToolsBridgeType) ??
  new Proxy({} as PdfToolsBridgeType, {get: () => missing});

export const PdfEditBridge: PdfEditBridgeType =
  (NativeModules.PdfEdit as PdfEditBridgeType) ??
  new Proxy({} as PdfEditBridgeType, {get: () => missing});

export const ImageEditBridge: ImageEditBridgeType =
  (NativeModules.ImageEdit as ImageEditBridgeType) ??
  new Proxy({} as ImageEditBridgeType, {get: () => missing});

export const MediaEditBridge: MediaEditBridgeType =
  (NativeModules.MediaEdit as MediaEditBridgeType) ??
  new Proxy({} as MediaEditBridgeType, {get: () => missing});

export const AudioPreviewBridge: AudioPreviewBridgeType =
  (NativeModules.AudioPreview as AudioPreviewBridgeType) ??
  new Proxy({} as AudioPreviewBridgeType, {get: () => missing});

/**
 * Where the preview player is, about ten times a second while it plays. A position of -1
 * means the app went to the background and the player was let go.
 */
export const onPreviewPosition = (fn: (p: {positionMs: number; playing: boolean}) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.AudioPreview);
  const sub = emitter.addListener('previewPosition', fn);
  return () => sub.remove();
};

export const ArchiveBridge: ArchiveBridgeType =
  (NativeModules.ArchiveBridge as ArchiveBridgeType) ??
  new Proxy({} as ArchiveBridgeType, {get: () => missing});

/** Fires while a large archive is being unpacked, so the ring keeps moving. */
export const onArchiveProgress = (fn: (p: ArchiveProgress) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.ArchiveBridge);
  const sub = emitter.addListener('archiveProgress', fn);
  return () => sub.remove();
};

/** Fires as each picture is added to a PDF, so the ring keeps moving. */
export const onPdfToolsProgress = (fn: (p: ArchiveProgress) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.PdfTools);
  const sub = emitter.addListener('pdfToolsProgress', fn);
  return () => sub.remove();
};

/** Fires as each page or file of a PDF edit is really finished. */
export const onPdfEditProgress = (fn: (p: ArchiveProgress) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.PdfEdit);
  const sub = emitter.addListener('pdfEditProgress', fn);
  return () => sub.remove();
};

/** Fires as each picture is really finished. */
export const onImageEditProgress = (fn: (p: ArchiveProgress) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.ImageEdit);
  const sub = emitter.addListener('imageEditProgress', fn);
  return () => sub.remove();
};

/** Fires as a video or audio job really advances; done and total are percent. */
export const onMediaEditProgress = (fn: (p: ArchiveProgress) => void) => {
  const emitter = new NativeEventEmitter(NativeModules.MediaEdit);
  const sub = emitter.addListener('mediaEditProgress', fn);
  return () => sub.remove();
};

export const isCancelled = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as {code?: string}).code === 'cancelled';

export const isPasswordError = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as {code?: string}).code === 'password';
