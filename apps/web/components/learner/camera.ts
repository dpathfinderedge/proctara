// Ownership stays with the entry screen through admission and the exam.
// A delayed permission response must never restart a closed session.
export class ExamCamera {
  private controller = new AbortController();
  private video: HTMLVideoElement | null = null;
  track: MediaStreamTrack | null = null;
  get signal() {
    return this.controller.signal;
  }
  stop() {
    this.controller.abort();
    this.track?.stop();
    if (this.video) {
      this.video.srcObject = null;
      this.video.remove();
    }
    this.video = null;
    this.track = null;
  }
  async open() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
      throw Error(
        "Use a current browser over HTTPS or request an alternative.",
      );
    this.stop();
    this.controller = new AbortController();
    const signal = this.signal;
    const timer = setTimeout(() => this.stop(), 20000);
    try {
      const ready = new Promise<never>((_, reject) =>
        signal.addEventListener(
          "abort",
          () => reject(Error("Camera cancelled or timed out. Try again.")),
          { once: true },
        ),
      );
      const stream = await Promise.race([
        ready,
        navigator.mediaDevices
          .getUserMedia({ video: true, audio: false })
          .then((stream) => {
            if (signal.aborted)
              stream.getTracks().forEach((track) => track.stop());
            return stream;
          }),
      ]);
      signal.addEventListener(
        "abort",
        () => stream.getTracks().forEach((t) => t.stop()),
        { once: true },
      );
      if (signal.aborted) {
        stream.getTracks().forEach((t) => t.stop());
        signal.throwIfAborted();
      }
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== "live")
        throw Error("Connect a working camera and try again.");
      this.track = track;
      const video = document.createElement("video");
      this.video = video;
      video.playsInline = true;
      video.muted = true;
      // Some engines defer stream playback until the element is attached.
      // The visible camera status belongs to the readiness or exam UI.
      video.setAttribute("aria-hidden", "true");
      video.className =
        "fixed top-0 left-0 size-px pointer-events-none opacity-0";
      document.body.append(video);
      video.srcObject = stream;
      await Promise.race([ready, video.play()]);
      if (track.muted)
        await Promise.race([
          ready,
          new Promise<void>((resolve) =>
            track.addEventListener("unmute", () => resolve(), {
              once: true,
              signal,
            }),
          ),
        ]);
      signal.throwIfAborted();
      if (!this.available())
        throw Error("No usable video. Check your camera and try again.");
    } catch (error) {
      if (signal === this.signal) this.stop();
      if (error instanceof DOMException) {
        if (error.name === "NotAllowedError")
          throw Error(
            "Camera access denied. Allow camera access in browser settings or request an alternative.",
            { cause: error },
          );
        if (error.name === "NotReadableError")
          throw Error("Camera busy. Close other camera apps and retry.", {
            cause: error,
          });
        throw Error("Camera unavailable. Connect a camera and retry.", {
          cause: error,
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  available() {
    return !!(
      this.video?.videoWidth &&
      this.video.videoHeight &&
      this.track?.readyState === "live" &&
      !this.track.muted
    );
  }
  async still() {
    const video = this.video;
    if (!video || !this.available() || document.hidden)
      throw Error("Camera unavailable");
    const canvas = document.createElement("canvas");
    const scale = Math.min(640 / video.videoWidth, 480 / video.videoHeight, 1);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Image capture unavailable");
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob ? resolve(blob) : reject(Error("Image encoding failed")),
        "image/jpeg",
        0.8,
      ),
    );
  }
}
