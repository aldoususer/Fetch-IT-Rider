"use client";

import { useEffect, useRef, useState } from "react";
import { ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readPickupQr } from "@/lib/pickup-qr";
import { startPickupCamera } from "@/lib/pickup-qr-camera";

export function PickupQrScanner({ bookingId, disabled, onScan }: {
  bookingId: string; disabled: boolean; onScan: (code: string) => void;
}) {
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const filePending = useRef(false);
  const canRead = useRef(true);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    canRead.current = true;
    return () => { canRead.current = false; };
  }, []);
  const scanCallback = useRef(onScan);
  useEffect(() => { scanCallback.current = onScan; }, [onScan]);

  useEffect(() => {
    if (!active || disabled || !video.current) return;
    return startPickupCamera(video.current, {
      onReady: () => setMessage("Point your camera at the passenger’s pickup QR."),
      onRead: text => {
        const result = readPickupQr(text, bookingId);
        if ("error" in result) { setError(result.error); return false; }
        scanCallback.current(result.code);
        setActive(false);
        setError(null);
        setMessage("");
        return true;
      },
      onError: text => { setActive(false); setMessage(""); setError(text); },
    });
  }, [active, disabled, bookingId]);


  async function scanFile(file: File) {
    if (disabled || filePending.current) return;
    setError(null);
    setMessage("");
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 8_000_000) {
      setError("Choose a PNG, JPG, or WebP QR image under 8 MB.");
      return;
    }
    filePending.current = true;
    setReadingFile(true);
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(file);
      const { default: decode } = await import("jsqr");
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Couldn’t open the QR image.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      const qr = decode(pixels.data, pixels.width, pixels.height);
      if (!qr) throw new Error("No QR code found. Try the saved image from the customer’s booking.");
      const result = readPickupQr(qr.data, bookingId);
      if ("error" in result) throw new Error(result.error);
      if (canRead.current) void scanCallback.current(result.code);
    } catch (failure) {
      if (canRead.current) setError(failure instanceof Error ? failure.message : "Couldn’t read this QR image.");
    } finally {
      bitmap?.close();
      filePending.current = false;
      if (canRead.current) setReadingFile(false);
    }
  }

  return (
    <div className="space-y-3">
      {active && !disabled ? <>
        <video ref={video} muted playsInline autoPlay aria-label="Pickup QR camera preview"
          className="aspect-square max-h-40 w-full rounded-xl bg-black object-contain" />
        <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => { setActive(false); setMessage(""); setError(null); }}>Stop scanning</Button>
      </> : <Button type="button" className="rd-service-action min-h-12 w-full" disabled={disabled || readingFile}
        onClick={() => { setError(null); setMessage("Opening camera… Allow camera access when asked."); setActive(true); }}>
        <ScanLine className="h-4 w-4" aria-hidden="true" /> {error ? 'Retry camera' : 'Scan QR'}
      </Button>}
      {!active && <label className="block space-y-1 text-sm font-medium">
        <span>Scan a saved QR image</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-sm"
          disabled={disabled || readingFile} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void scanFile(file);
          }} />
      </label>}
      {readingFile && <p role="status" className="text-sm">Reading pickup QR…</p>}
      {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
