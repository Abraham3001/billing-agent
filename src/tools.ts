// The agent's tools. Read tools run freely; tools with side effects run only after a human approves
// a plain-language summary that is computed by the same validation the real action uses.
import type Anthropic from '@anthropic-ai/sdk';
import { FORMAS_PAGO, money, type ItemEntrada, type Store } from './store.ts';

export interface ToolSpec {
  def: Anthropic.Tool;
  /** Side effect: returns the summary the human approves. Throws BusinessError if the action is invalid. */
  approval?: (store: Store, input: any) => string;
  run: (store: Store, input: any) => unknown;
}

const itemSchema = {
  type: 'object',
  properties: {
    codigo: { type: 'string', description: 'Product code from buscar_productos.' },
    cantidad: { type: 'number', description: 'Quantity, greater than 0.' },
    precioUnitario: { type: 'number', description: 'Unit price in USD before VAT. Omit to use the catalog price.' },
    ivaPorcentaje: { type: 'number', enum: [0, 5, 15], description: "VAT rate. Omit to use the product's rate." },
  },
  required: ['codigo', 'cantidad'],
} as const;

const resumenFactura = (store: Store, p: { clienteId: string; items: ItemEntrada[]; formaPago: string }) => {
  const v = store.validarEmision(p);
  const lineas = v.lineas.map((l) => `${l.cantidad} × ${l.descripcion} a ${money(l.precioCents)} (IVA ${l.ivaPorcentaje} %)`).join('; ');
  return `Emitir factura a ${v.cliente.nombre} (${v.cliente.identificacion}): ${lineas}. Subtotal ${money(v.subtotalCents)}, IVA ${money(v.ivaCents)}, total ${money(v.totalCents)}. Pago: ${v.formaPago}.`;
};

export const TOOLS: ToolSpec[] = [
  {
    def: {
      name: 'buscar_clientes',
      description: 'Search customers by name, ID number (cédula/RUC) or email. Returns every match; if several match, ask the user which one.',
      input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] },
    },
    run: (s, i) => ({ clientes: s.buscarClientes(i.consulta) }),
  },
  {
    def: {
      name: 'crear_cliente',
      description: 'Create a customer. The ID must be a valid Ecuadorian cédula (10 digits) or RUC (13 digits); it is checked here. Only use data the user gave you.',
      input_schema: {
        type: 'object',
        properties: { identificacion: { type: 'string' }, nombre: { type: 'string' }, correo: { type: 'string' } },
        required: ['identificacion', 'nombre'],
      },
    },
    run: (s, i) => ({ cliente: s.crearCliente(i) }),
  },
  {
    def: {
      name: 'buscar_productos',
      description: 'Search the product and service catalog by code or words in the description. Returns code, price in cents and VAT rate.',
      input_schema: { type: 'object', properties: { consulta: { type: 'string' } }, required: ['consulta'] },
    },
    run: (s, i) => ({ productos: s.buscarProductos(i.consulta) }),
  },
  {
    def: {
      name: 'listar_facturas',
      description: 'List invoices with optional filters. Dates are YYYY-MM-DD, inclusive. Returns each invoice and a summary with totals by state (authorized, voided, returned). Use the summary for totals instead of adding by hand.',
      input_schema: {
        type: 'object',
        properties: {
          clienteId: { type: 'string' },
          desde: { type: 'string' },
          hasta: { type: 'string' },
          estado: { type: 'string', enum: ['AUTORIZADO', 'DEVUELTA', 'ANULADA'] },
        },
      },
    },
    run: (s, i) => s.listarFacturas(i),
  },
  {
    def: {
      name: 'ver_factura',
      description: 'Full detail of one invoice: lines, totals, state, access key and any SRI (tax authority) messages. Number format 001-001-000000123.',
      input_schema: { type: 'object', properties: { numero: { type: 'string' } }, required: ['numero'] },
    },
    run: (s, i) => {
      const f = s.factura(i.numero);
      return { ...f, cliente: s.cliente(f.clienteId).nombre, total: money(f.totalCents) };
    },
  },
  {
    def: {
      name: 'emitir_factura',
      description: 'Issue an invoice and send it to the SRI. Side effect: the user is asked to approve a summary first. Validates VAT regime, final-consumer cap and payment method.',
      input_schema: {
        type: 'object',
        properties: {
          clienteId: { type: 'string', description: 'Customer id from buscar_clientes or crear_cliente (e.g. "c1").' },
          items: { type: 'array', items: itemSchema, minItems: 1 },
          formaPago: { type: 'string', enum: [...FORMAS_PAGO] },
        },
        required: ['clienteId', 'items', 'formaPago'],
      },
    },
    approval: resumenFactura,
    run: (s, i) => {
      const f = s.emitirFactura(i);
      return { numero: f.numero, estado: f.estado, total: money(f.totalCents), claveAcceso: f.claveAcceso };
    },
  },
  {
    def: {
      name: 'anular_factura',
      description: 'Void an authorized invoice. Side effect: the user is asked to approve first. Only for invoices issued by mistake.',
      input_schema: { type: 'object', properties: { numero: { type: 'string' }, motivo: { type: 'string' } }, required: ['numero', 'motivo'] },
    },
    approval: (s, i) => {
      const f = s.validarAnulacion(i.numero);
      return `Anular la factura ${f.numero} de ${s.cliente(f.clienteId).nombre} por ${money(f.totalCents)}. Motivo: ${i.motivo}.`;
    },
    run: (s, i) => {
      const f = s.anularFactura(i.numero, i.motivo);
      return { numero: f.numero, estado: f.estado };
    },
  },
  {
    def: {
      name: 'reenviar_correo',
      description: "Email the invoice (PDF and XML) again. Side effect: the user is asked to approve first. Defaults to the customer's email.",
      input_schema: { type: 'object', properties: { numero: { type: 'string' }, correo: { type: 'string' } }, required: ['numero'] },
    },
    approval: (s, i) => {
      const v = s.validarReenvio(i.numero, i.correo);
      return `Enviar la factura ${v.factura.numero} a ${v.correo}.`;
    },
    run: (s, i) => s.reenviarCorreo(i.numero, i.correo),
  },
];
