import { useEffect, useState } from "react";
import QRCode from "qrcode";

interface PairingQRCodeProps {
  payload: string;
  size?: number;
}

export function PairingQRCode({ payload, size = 208 }: PairingQRCodeProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const value = payload.trim();
    if (!value) {
      setDataUrl(null);
      return;
    }

    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#09090b",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [payload, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="mx-auto rounded-xl bg-bg-base border border-border-subtle flex items-center justify-center text-xs text-text-muted"
      >
        Generating QR...
      </div>
    );
  }

  return (
    <div className="inline-block rounded-2xl bg-white p-3 shadow-lg ring-1 ring-border-subtle">
      <img
        src={dataUrl}
        alt="PisoLite PC Pairing QR Code"
        width={size}
        height={size}
        className="block rounded-lg"
      />
    </div>
  );
}
