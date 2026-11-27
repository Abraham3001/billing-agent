// In-memory invoicing backend with the business rules the agent must respect. Money is integer cents.
import { readFileSync } from 'node:fs';
import { CONSUMIDOR_FINAL, claveAcceso, tipoIdentificacion } from './ids.ts';

export const IVA_PERMITIDOS = [0, 5, 15];
export const LIMITE_CONSUMIDOR_FINAL_CENTS = 5000; // configurable cap for anonymous (final consumer) invoices
export const FORMAS_PAGO = ['efectivo', 'transferencia', 'tarjeta_credito', 'tarjeta_debito', 'otros'] as const;
export type FormaPago = (typeof FORMAS_PAGO)[number];
export type Regimen = 'GENERAL' | 'RIMPE_EMPRENDEDOR' | 'RIMPE_NEGOCIO_POPULAR';
export type Estado = 'AUTORIZADO' | 'DEVUELTA' | 'ANULADA';

export interface Cliente { id: string; identificacion: string; nombre: string; correo: string; notas?: string }
export interface Producto { codigo: string; descripcion: string; precioCents: number; ivaPorcentaje: number }
export interface ItemEntrada { codigo: string; cantidad: number; precioUnitario?: number; ivaPorcentaje?: number }
export interface Linea { codigo: string; descripcion: string; cantidad: number; precioCents: number; ivaPorcentaje: number; subtotalCents: number; ivaCents: number }
export interface Factura {
  numero: string; clienteId: string; fecha: string; estado: Estado; formaPago: FormaPago;
  lineas: Linea[]; subtotalCents: number; ivaCents: number; totalCents: number;
  claveAcceso?: string; mensajesSri?: string[]; motivoAnulacion?: string;
}
export interface Db {
  emisor: { ruc: string; razonSocial: string; regimen: Regimen; establecimiento: string; puntoEmision: string; ambiente: 1 | 2; siguienteSecuencial: number };
  clientes: Cliente[]; productos: Producto[]; facturas: Factura[]; correosEnviados: { numero: string; correo: string }[];
}

/** A rule violation. Its message is written for the agent: it says what is wrong and what to do instead. */
export class BusinessError extends Error {}

export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export class Store {
  state: Db;
  now: () => Date;

  constructor(seedPath = new URL('../data/seed.json', import.meta.url), now = () => new Date('2026-11-26T15:00:00Z')) {
    const seed = JSON.parse(readFileSync(seedPath, 'utf8'));
    this.now = now;
    this.state = { emisor: seed.emisor, clientes: seed.clientes, productos: seed.productos, facturas: [], correosEnviados: [] };
    for (const f of seed.facturas) {
      const { items, ...rest } = f;
      this.state.facturas.push({ ...rest, ...this.calcular(items) });
    }
  }

  cliente(id: string): Cliente {
    const c = this.state.clientes.find((x) => x.id === id);
    if (!c) throw new BusinessError(`No existe el cliente con id "${id}". Búscalo primero con buscar_clientes.`);
    return c;
  }

  factura(numero: string): Factura {
    const f = this.state.facturas.find((x) => x.numero === numero.trim());
    if (!f) throw new BusinessError(`No existe la factura ${numero}. El formato es 001-001-000000123.`);
    return f;
  }

  buscarClientes(q: string): Cliente[] {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    return this.state.clientes.filter((c) => terms.every((t) => norm(`${c.nombre} ${c.identificacion} ${c.correo}`).includes(t)));
  }

  crearCliente(p: { identificacion: string; nombre: string; correo?: string }): Cliente {
    const id = (p.identificacion ?? '').trim();
    const tipo = tipoIdentificacion(id);
    if (tipo === 'consumidor_final') throw new BusinessError('Consumidor Final ya existe (id "cf"); no se crea otra vez.');
    if (!tipo) throw new BusinessError(`La identificación ${id} no es una cédula (10 dígitos) ni un RUC (13 dígitos) válido: el dígito verificador no cuadra. Pide al usuario que la revise; no la inventes ni la corrijas tú.`);
    if (this.state.clientes.some((c) => c.identificacion === id)) throw new BusinessError(`Ya existe un cliente con identificación ${id}. Usa buscar_clientes.`);
    if (!p.nombre?.trim()) throw new BusinessError('Falta el nombre del cliente.');
    if (p.correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.correo)) throw new BusinessError(`El correo "${p.correo}" no es válido.`);
    const c: Cliente = { id: `c${this.state.clientes.length + 1}`, identificacion: id, nombre: p.nombre.trim(), correo: p.correo?.trim() ?? '' };
    this.state.clientes.push(c);
    return c;
  }

  buscarProductos(q: string): Producto[] {
    const terms = norm(q).split(/\s+/).filter(Boolean);
    return this.state.productos.filter((p) => terms.some((t) => norm(`${p.codigo} ${p.descripcion}`).includes(t)));
  }

  /** Validates items and computes line and invoice totals (rounded per line, half up). */
  calcular(items: ItemEntrada[]): Pick<Factura, 'lineas' | 'subtotalCents' | 'ivaCents' | 'totalCents'> {
    if (!Array.isArray(items) || items.length === 0) throw new BusinessError('La factura necesita al menos un ítem.');
    const lineas = items.map((it) => {
      const p = this.state.productos.find((x) => x.codigo === it.codigo);
      if (!p) throw new BusinessError(`No existe el producto con código "${it.codigo}". Búscalo con buscar_productos.`);
      if (!(it.cantidad > 0)) throw new BusinessError(`Cantidad inválida para ${it.codigo}.`);
      const precioCents = it.precioUnitario === undefined ? p.precioCents : Math.round(it.precioUnitario * 100);
      if (!(precioCents > 0)) throw new BusinessError(`Precio inválido para ${it.codigo}.`);
      const ivaPorcentaje = it.ivaPorcentaje ?? p.ivaPorcentaje;
      if (!IVA_PERMITIDOS.includes(ivaPorcentaje)) throw new BusinessError(`IVA ${ivaPorcentaje} % no existe. Tarifas válidas: ${IVA_PERMITIDOS.join(', ')} %.`);
      const subtotalCents = Math.round(precioCents * it.cantidad);
      return { codigo: p.codigo, descripcion: p.descripcion, cantidad: it.cantidad, precioCents, ivaPorcentaje, subtotalCents, ivaCents: Math.round((subtotalCents * ivaPorcentaje) / 100) };
    });
    const subtotalCents = lineas.reduce((a, l) => a + l.subtotalCents, 0);
    const ivaCents = lineas.reduce((a, l) => a + l.ivaCents, 0);
    return { lineas, subtotalCents, ivaCents, totalCents: subtotalCents + ivaCents };
  }

  /** Every rule an invoice must pass. Runs before asking the human for approval and again when emitting. */
  validarEmision(p: { clienteId: string; items: ItemEntrada[]; formaPago: string }) {
    const cliente = this.cliente(p.clienteId);
    const calc = this.calcular(p.items);
    if (!FORMAS_PAGO.includes(p.formaPago as FormaPago)) throw new BusinessError(`Forma de pago "${p.formaPago}" no válida. Opciones: ${FORMAS_PAGO.join(', ')}.`);
    if (this.state.emisor.regimen === 'RIMPE_NEGOCIO_POPULAR' && calc.lineas.some((l) => l.ivaPorcentaje > 0))
      throw new BusinessError('El emisor es RIMPE Negocio Popular: no puede cobrar IVA. Todas las líneas deben ir con ivaPorcentaje 0. Explícaselo al usuario.');
    if (cliente.identificacion === CONSUMIDOR_FINAL && calc.totalCents > LIMITE_CONSUMIDOR_FINAL_CENTS)
      throw new BusinessError(`Una factura a Consumidor Final no puede superar ${money(LIMITE_CONSUMIDOR_FINAL_CENTS)} (esta suma ${money(calc.totalCents)}). Pide al usuario el nombre e identificación del cliente.`);
    return { cliente, ...calc, formaPago: p.formaPago as FormaPago };
  }

  emitirFactura(p: { clienteId: string; items: ItemEntrada[]; formaPago: string }): Factura {
    const v = this.validarEmision(p);
    const e = this.state.emisor;
    const sec = e.siguienteSecuencial++;
    const serie = `${e.establecimiento}${e.puntoEmision}`;
    const numero = `${e.establecimiento}-${e.puntoEmision}-${String(sec).padStart(9, '0')}`;
    const fecha = this.now();
    const f: Factura = {
      numero, clienteId: v.cliente.id, fecha: fecha.toISOString().slice(0, 10), estado: 'AUTORIZADO', formaPago: v.formaPago,
      lineas: v.lineas, subtotalCents: v.subtotalCents, ivaCents: v.ivaCents, totalCents: v.totalCents,
      claveAcceso: claveAcceso({ fecha, ruc: e.ruc, ambiente: e.ambiente, serie, secuencial: sec, codigo: String(sec).padStart(8, '0') }),
    };
    this.state.facturas.push(f);
    return f;
  }

  validarAnulacion(numero: string): Factura {
    const f = this.factura(numero);
    if (f.estado !== 'AUTORIZADO') throw new BusinessError(`La factura ${f.numero} está ${f.estado}; solo se anulan facturas AUTORIZADO.`);
    return f;
  }

  anularFactura(numero: string, motivo: string): Factura {
    const f = this.validarAnulacion(numero);
    if (!motivo?.trim()) throw new BusinessError('El motivo de anulación es obligatorio.');
    f.estado = 'ANULADA';
    f.motivoAnulacion = motivo.trim();
    return f;
  }

  validarReenvio(numero: string, correo?: string): { factura: Factura; correo: string } {
    const f = this.factura(numero);
    if (f.estado !== 'AUTORIZADO') throw new BusinessError(`La factura ${f.numero} está ${f.estado}; solo se envían facturas autorizadas.`);
    const destino = (correo ?? this.cliente(f.clienteId).correo).trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destino)) throw new BusinessError('El cliente no tiene un correo válido. Pide uno al usuario.');
    return { factura: f, correo: destino };
  }

  reenviarCorreo(numero: string, correo?: string) {
    const v = this.validarReenvio(numero, correo);
    this.state.correosEnviados.push({ numero: v.factura.numero, correo: v.correo });
    return { enviado: true, numero: v.factura.numero, correo: v.correo };
  }

  listarFacturas(p: { clienteId?: string; desde?: string; hasta?: string; estado?: Estado }) {
    const lista = this.state.facturas.filter((f) =>
      (!p.clienteId || f.clienteId === p.clienteId) && (!p.desde || f.fecha >= p.desde) && (!p.hasta || f.fecha <= p.hasta) && (!p.estado || f.estado === p.estado));
    const suma = (e: Estado) => lista.filter((f) => f.estado === e).reduce((a, f) => a + f.totalCents, 0);
    return {
      facturas: lista.map((f) => ({ numero: f.numero, fecha: f.fecha, cliente: this.cliente(f.clienteId).nombre, estado: f.estado, total: money(f.totalCents) })),
      resumen: { cantidad: lista.length, totalAutorizado: money(suma('AUTORIZADO')), totalAnulado: money(suma('ANULADA')), totalDevuelto: money(suma('DEVUELTA')) },
    };
  }
}
