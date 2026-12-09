/** Normalizza un numero di telefono nel formato usato da WhatsApp: solo cifre, con prefisso internazionale. */
export function normalizzaTelefono(input: string | null | undefined, prefissoDefault = "39"): string | null {
  if (!input) return null;
  let s = input.trim().replace(/[^\d+]/g, "");
  if (!s) return null;
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  else if (s.length <= 10) s = prefissoDefault + s; // numero nazionale (es. 3331234567)
  return s.replace(/\D/g, "") || null;
}

export function formattaTelefono(n: string | null | undefined) {
  if (!n) return "";
  // numeri italiani: +39 331 141 9804 (cellulari) o +39 02 1234 5678 (fissi)
  const it = n.match(/^39(3\d{2})(\d{3})(\d{3,4})$/);
  if (it) return `+39 ${it[1]} ${it[2]} ${it[3]}`;
  const fisso = n.match(/^39(0\d{1,3})(\d{3,4})(\d{3,4})$/);
  if (fisso) return `+39 ${fisso[1]} ${fisso[2]} ${fisso[3]}`;
  return "+" + n;
}
