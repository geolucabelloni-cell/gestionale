"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Video, Square, Circle, RotateCcw, Save, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { registraVideoFirma } from "@/app/(app)/clienti/firma-actions";

const MAX_SECONDI = 5 * 60;
const MESI = ["GEN", "FEB", "MAR", "APR", "MAG", "GIU", "LUG", "AGO", "SET", "OTT", "NOV", "DIC"];

/** Primo formato video supportato dal browser (Chrome/Edge: webm; Safari: mp4). */
function formato() {
  for (const t of ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  return "";
}
const tempo = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Registrazione con webcam e microfono della firma della procura, salvata nella pratica (cartella «Procure»).
 * Serve il consenso del cliente; massimo 5 minuti; prima di salvare si può rivedere e rifare.
 */
export function RegistraFirma({ clientId, officeId, caseId, cliente }: { clientId: string; officeId: string; caseId: string | null; cliente: string }) {
  const [aperto, setAperto] = useState(false);
  return (
    <>
      <button className="btn-secondary" onClick={() => setAperto(true)}>
        <Video size={16} /> Registra firma procura
      </button>
      {aperto && <Registratore clientId={clientId} officeId={officeId} caseId={caseId} cliente={cliente} onChiudi={() => setAperto(false)} />}
    </>
  );
}

function Registratore({
  clientId,
  officeId,
  caseId,
  cliente,
  onChiudi,
}: {
  clientId: string;
  officeId: string;
  caseId: string | null;
  cliente: string;
  onChiudi: () => void;
}) {
  const router = useRouter();
  const anteprima = useRef<HTMLVideoElement>(null);
  const flusso = useRef<MediaStream | null>(null);
  const registratore = useRef<MediaRecorder | null>(null);
  const pezzi = useRef<Blob[]>([]);
  const [telecamere, setTelecamere] = useState<MediaDeviceInfo[]>([]);
  const [telecamera, setTelecamera] = useState("");
  const [consenso, setConsenso] = useState(false);
  const [stato, setStato] = useState<"pronto" | "registra" | "rivedi" | "salva">("pronto");
  const [secondi, setSecondi] = useState(0);
  const [video, setVideo] = useState<{ blob: Blob; url: string; secondi: number } | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [webcamPronta, setWebcamPronta] = useState(false);
  const inizio = useRef(0);

  // webcam + microfono (il browser chiede il permesso la prima volta)
  useEffect(() => {
    let annullato = false;
    (async () => {
      try {
        flusso.current?.getTracks().forEach((t) => t.stop());
        const s = await navigator.mediaDevices.getUserMedia({
          video: telecamera ? { deviceId: { exact: telecamera }, width: 1280, height: 720 } : { width: 1280, height: 720 },
          audio: true,
        });
        if (annullato) return s.getTracks().forEach((t) => t.stop());
        flusso.current = s;
        setWebcamPronta(true);
        if (anteprima.current) {
          anteprima.current.srcObject = s;
          anteprima.current.play().catch(() => {});
        }
        const dispositivi = await navigator.mediaDevices.enumerateDevices();
        setTelecamere(dispositivi.filter((d) => d.kind === "videoinput"));
      } catch (e) {
        setErrore(
          e instanceof DOMException && e.name === "NotAllowedError"
            ? "Il browser non ha il permesso di usare webcam e microfono: consentilo dall'icona a sinistra dell'indirizzo, poi riapri."
            : "Webcam o microfono non trovati: collegali e riprova.",
        );
      }
    })();
    return () => {
      annullato = true;
    };
  }, [telecamera]);
  useEffect(() => () => flusso.current?.getTracks().forEach((t) => t.stop()), []);

  // tempo che scorre e stop automatico a 5 minuti
  useEffect(() => {
    if (stato !== "registra") return;
    const inizio = Date.now();
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - inizio) / 1000);
      setSecondi(s);
      if (s >= MAX_SECONDI) registratore.current?.stop();
    }, 250);
    return () => clearInterval(t);
  }, [stato]);

  const avvia = () => {
    if (!flusso.current) return;
    pezzi.current = [];
    const tipo = formato();
    const r = new MediaRecorder(flusso.current, { ...(tipo ? { mimeType: tipo } : {}), videoBitsPerSecond: 1_000_000, audioBitsPerSecond: 64_000 });
    r.ondataavailable = (e) => e.data.size && pezzi.current.push(e.data);
    r.onstop = () => {
      const blob = new Blob(pezzi.current, { type: (tipo || "video/webm").split(";")[0] });
      setVideo((v) => {
        if (v) URL.revokeObjectURL(v.url);
        return { blob, url: URL.createObjectURL(blob), secondi: Math.max(1, Math.round((Date.now() - inizio.current) / 1000)) };
      });
      setStato("rivedi");
    };
    registratore.current = r;
    inizio.current = Date.now();
    r.start(1000);
    setSecondi(0);
    setStato("registra");
  };

  const salva = async () => {
    if (!video) return;
    setStato("salva");
    setErrore(null);
    const oggi = new Date();
    const giorno = `${String(oggi.getDate()).padStart(2, "0")}${MESI[oggi.getMonth()]}${String(oggi.getFullYear()).slice(2)}`;
    const est = video.blob.type.includes("mp4") ? "mp4" : "webm";
    const nome = `Firma procura - ${cliente} - ${giorno}.${est}`;
    const path = `${officeId}/${clientId}/${crypto.randomUUID()}-firma-procura.${est}`;
    const { error } = await createClient().storage.from("documenti").upload(path, video.blob, { contentType: video.blob.type });
    if (error) {
      setErrore("Caricamento non riuscito: " + error.message);
      return setStato("rivedi");
    }
    const r = await registraVideoFirma({
      clientId,
      caseId,
      storagePath: path,
      mime: video.blob.type,
      dimensione: video.blob.size,
      secondi: video.secondi,
      nome,
      consenso,
    });
    if (r.errore) {
      setErrore(r.errore);
      return setStato("rivedi");
    }
    flusso.current?.getTracks().forEach((t) => t.stop());
    router.refresh();
    onChiudi();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-label="Registra firma procura">
      <div className="card w-full max-w-2xl space-y-3 p-5 text-sm">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Registrazione della firma della procura – {cliente}</h3>
          <button className="text-slate-400 hover:text-slate-600" onClick={onChiudi} disabled={stato === "registra" || stato === "salva"} aria-label="Chiudi">
            <X size={18} />
          </button>
        </div>
        {errore && <p className="rounded bg-red-50 px-3 py-2 text-red-700">{errore}</p>}

        {stato === "rivedi" && video ? (
          <video src={video.url} controls className="aspect-video w-full rounded bg-black" aria-label="Video registrato" />
        ) : (
          <div className="relative">
            <video ref={anteprima} muted playsInline className="aspect-video w-full rounded bg-black" aria-label="Anteprima webcam" />
            {stato === "registra" && (
              <span className="absolute top-2 left-2 flex items-center gap-1 rounded bg-red-600 px-2 py-0.5 text-xs font-medium text-white">
                <Circle size={10} className="fill-white" /> REC {tempo(secondi)} / {tempo(MAX_SECONDI)}
              </span>
            )}
          </div>
        )}

        {telecamere.length > 1 && stato === "pronto" && (
          <select className="input" value={telecamera} onChange={(e) => setTelecamera(e.target.value)} aria-label="Webcam">
            <option value="">Webcam predefinita</option>
            {telecamere.map((t, i) => (
              <option key={t.deviceId} value={t.deviceId}>
                {t.label || `Webcam ${i + 1}`}
              </option>
            ))}
          </select>
        )}

        {stato === "pronto" && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={consenso} onChange={(e) => setConsenso(e.target.checked)} />
            <span>
              Il cliente è stato informato e <b>acconsente</b> alla registrazione video e audio della firma, come prova della sottoscrizione della procura.
            </span>
          </label>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {stato === "pronto" && (
            <button className="btn-primary" disabled={!consenso || !webcamPronta || !!errore} onClick={avvia}>
              <Circle size={14} /> Avvia registrazione
            </button>
          )}
          {stato === "registra" && (
            <button className="btn-primary" onClick={() => registratore.current?.stop()}>
              <Square size={14} /> Ferma
            </button>
          )}
          {(stato === "rivedi" || stato === "salva") && (
            <>
              <button className="btn-ghost" disabled={stato === "salva"} onClick={() => setStato("pronto")}>
                <RotateCcw size={14} /> Rifai
              </button>
              <button className="btn-primary" disabled={stato === "salva"} onClick={salva}>
                <Save size={14} /> {stato === "salva" ? "Salvataggio…" : "Salva nella pratica"}
              </button>
            </>
          )}
        </div>
        <p className="text-xs text-slate-500">
          Massimo 5 minuti. Il video resta nella pratica (cartella «Procure») e nel backup; la sua impronta viene registrata per dimostrare che non è stato
          modificato.
        </p>
      </div>
    </div>
  );
}
