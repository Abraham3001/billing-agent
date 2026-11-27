// Ecuadorian identifiers: cédula / RUC check digits and the SRI 49-digit access key ("clave de acceso").

export const CONSUMIDOR_FINAL = '9999999999999';

export function validarCedula(id: string): boolean {
  if (!/^\d{10}$/.test(id)) return false;
  const prov = Number(id.slice(0, 2));
  if (!((prov >= 1 && prov <= 24) || prov === 30) || Number(id[2]) > 5) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const p = Number(id[i]) * (i % 2 === 0 ? 2 : 1);
    sum += p > 9 ? p - 9 : p;
  }
  return (10 - (sum % 10)) % 10 === Number(id[9]);
}

function mod11(digits: string, weights: number[]): number {
  const s = weights.reduce((acc, w, i) => acc + w * Number(digits[i]), 0);
  const r = 11 - (s % 11);
  return r === 11 ? 0 : r;
}

export function validarRuc(id: string): boolean {
  if (!/^\d{13}$/.test(id) || id.endsWith('000')) return false;
  const third = Number(id[2]);
  if (third < 6) return validarCedula(id.slice(0, 10)); // natural person: cédula + establishment
  if (third === 9) return mod11(id, [4, 3, 2, 7, 6, 5, 4, 3, 2]) === Number(id[9]); // private company
  if (third === 6) return mod11(id, [3, 2, 7, 6, 5, 4, 3, 2]) === Number(id[8]); // public entity
  return false;
}

export type TipoId = 'cedula' | 'ruc' | 'consumidor_final';
export function tipoIdentificacion(id: string): TipoId | null {
  if (id === CONSUMIDOR_FINAL) return 'consumidor_final';
  if (validarCedula(id)) return 'cedula';
  if (validarRuc(id)) return 'ruc';
  return null;
}

// Clave de acceso: date(8) + doc type(2) + RUC(13) + environment(1) + series(6) + sequence(9)
// + numeric code(8) + emission type(1) + check digit(1, mod 11 with weights 2..7 from the right).
export function digitoClave(base48: string): number {
  let sum = 0;
  let w = 2;
  for (let i = base48.length - 1; i >= 0; i--) {
    sum += Number(base48[i]) * w;
    w = w === 7 ? 2 : w + 1;
  }
  const r = 11 - (sum % 11);
  return r === 11 ? 0 : r === 10 ? 1 : r;
}

export function claveAcceso(p: { fecha: Date; ruc: string; ambiente: 1 | 2; serie: string; secuencial: number; codigo: string }): string {
  const d = p.fecha;
  const fecha = `${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCMonth() + 1).padStart(2, '0')}${d.getUTCFullYear()}`;
  const base = `${fecha}01${p.ruc}${p.ambiente}${p.serie}${String(p.secuencial).padStart(9, '0')}${p.codigo}1`;
  return base + digitoClave(base);
}
