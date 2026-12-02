// Cobros reales: lo que de verdad se cobró (sueldo y extra). Registro aparte de la proyección.

import test from 'node:test';
import assert from 'node:assert/strict';
import { crearPlanillaFalsa, ENCABEZADO } from './__pruebas__/planillaFalsa.mjs';
import { ErrorValidacion } from './errores.js';

const cliente = await import('./sheetsClient.js');
const data = await import('./data.js');
const logic = await import('./logic.js');
const dashboard = await import('./dashboard.js');

function nueva(config = []) {
  const p = crearPlanillaFalsa({ base: [ENCABEZADO], config });
  cliente.__prueba.reiniciar();
  cliente.__prueba.usarSheets(p.api);
  data.__prueba.reiniciar();
  return p;
}

test('se anotan cobros de sueldo y de extra, y la lista vuelve del más nuevo al más viejo', async () => {
  nueva();
  await logic.agregarCobro({ fecha: '2026-09-30', monto: 1800000, tipo: 'sueldo' });
  await logic.agregarCobro({ fecha: '2026-10-30', monto: 1877000, tipo: 'sueldo', nota: 'Octubre' });
  const lista = await logic.agregarCobro({ fecha: '2026-10-15', monto: 120000, tipo: 'extra', nota: 'Turnos' });
  assert.deepEqual(lista.map((c) => [c.fecha, c.tipo, c.monto, c.nota]), [
    ['2026-10-30', 'sueldo', 1877000, 'Octubre'],
    ['2026-10-15', 'extra', 120000, 'Turnos'],
    ['2026-09-30', 'sueldo', 1800000, '']
  ]);
  assert.deepEqual((await logic.getCobros()).map((c) => c.id), lista.map((c) => c.id), 'lo guardado es lo mismo');
});

test('la fecha puede venir como día/mes/año y se valida todo antes de guardar', async () => {
  nueva();
  const l = await logic.agregarCobro({ fecha: '30/10/2026', monto: '1500000', tipo: 'sueldo' });
  assert.equal(l[0].fecha, '2026-10-30');
  for (const mala of [
    { fecha: '2026-13-45', monto: 1, tipo: 'sueldo' }, { fecha: 'ayer', monto: 1, tipo: 'sueldo' }, { monto: 1, tipo: 'sueldo' },
    { fecha: '2026-10-30', monto: 0, tipo: 'sueldo' }, { fecha: '2026-10-30', monto: -5, tipo: 'sueldo' },
    { fecha: '2026-10-30', monto: 'abc', tipo: 'sueldo' }, { fecha: '2026-10-30', monto: 1e15, tipo: 'sueldo' },
    { fecha: '2026-10-30', monto: 1, tipo: 'aguinaldo' }, { fecha: '2026-10-30', monto: 1 }
  ]) {
    await assert.rejects(() => logic.agregarCobro(mala), ErrorValidacion, JSON.stringify(mala));
  }
  assert.equal((await logic.getCobros()).length, 1, 'los inválidos no se guardaron');
});

test('una nota que Sheets leería como fórmula se guarda como texto', async () => {
  nueva();
  const l = await logic.agregarCobro({ fecha: '2026-10-30', monto: 1, tipo: 'extra', nota: '=SUMA(1;1)' });
  assert.equal(l[0].nota, "'=SUMA(1;1)");
});

test('eliminar quita solo ese cobro', async () => {
  nueva();
  await logic.agregarCobro({ fecha: '2026-09-30', monto: 1, tipo: 'sueldo' });
  const lista = await logic.agregarCobro({ fecha: '2026-10-30', monto: 2, tipo: 'sueldo' });
  const resto = await logic.eliminarCobro(lista[0].id);
  assert.deepEqual(resto.map((c) => c.monto), [1]);
  assert.deepEqual((await logic.eliminarCobro('no-existe')).map((c) => c.monto), [1], 'un id que no existe no cambia nada');
});

test('cobros guardados con datos rotos se ignoran en vez de romper la lectura', async () => {
  nueva([['SUELDO_COBROS', JSON.stringify([{ id: 'a', fecha: '2026-10-30', monto: 5, tipo: 'sueldo' }, { id: 'b', fecha: 'mal', monto: 5, tipo: 'sueldo' }, { id: 'c', fecha: '2026-10-30', monto: 5, tipo: 'raro' }, null])]]);
  assert.deepEqual((await logic.getCobros()).map((c) => c.id), ['a']);
});

test('los datos de Gráficos traen los cobros, y un sueldo cobrado manda desde el mes siguiente; un extra suma para el aguinaldo', async () => {
  const cfg = [['DOLAR_BLUE_CACHE', '1500'], ['DOLAR_BLUE_CACHE_TS', String(Date.now())], ['SUELDO_SCHEDULE', JSON.stringify([{ key: '2026-8', monto: 1000000 }])], ['PISO_DISPONIBLE', '100000']];
  nueva(cfg);
  const antes = await dashboard.getGraficosData(new Date('2026-11-10T15:00:00Z'));
  await logic.agregarCobro({ fecha: '2026-10-30', monto: 9999999, tipo: 'extra' });
  const despues = await dashboard.getGraficosData(new Date('2026-11-10T15:00:00Z'));
  assert.equal(despues.cobros.length, 1);
  const proyectado = (g) => g.meses.map((m) => [m.key, m.ingresos, m.gastos, m.ahorroProyectado]);
  assert.equal(despues.meses.find((m) => m.key === '2027-0').ingresos, 6499999.5);
  const sinEnero = (g) => proyectado(g).filter(([key]) => key !== '2027-0');
  assert.deepEqual(sinEnero(despues), sinEnero(antes));
  assert.equal(despues.meses.find((m) => m.key === '2026-9').ingresosReal, 9999999, 'lo cobrado sí aparece como ingreso real de ese mes');
  await logic.agregarCobro({ fecha: '2026-11-30', monto: 1987555, tipo: 'sueldo' });
  const conSueldo = await dashboard.getGraficosData(new Date('2026-11-10T15:00:00Z'));
  assert.equal(conSueldo.meses.find((m) => m.key === '2026-11').ingresos, 1987555, 'el sueldo del 30/11 es el de diciembre');
  assert.equal(conSueldo.meses.find((m) => m.key === '2026-10').ingresos, antes.meses.find((m) => m.key === '2026-10').ingresos, 'noviembre no cambia');
});

test('conUltimoCobro: el sueldo cobrado el 30/11 es el de diciembre y pisa tramos posteriores', async () => {
  const logic = await import('./logic.js');
  const tramos = [{ key: '2026-8', monto: 100 }, { key: '2026-11', monto: 200 }, { key: '2027-2', monto: 300 }];
  const cobros = [{ id: 'a', fecha: '2026-11-30', monto: 999, tipo: 'sueldo' }, { id: 'b', fecha: '2026-11-30', monto: 5, tipo: 'extra' }];
  assert.deepEqual(logic.conUltimoCobro(tramos, cobros), [{ key: '2026-8', monto: 100 }, { key: '2026-11', monto: 999 }]);
  assert.deepEqual(logic.conUltimoCobro(tramos, [{ id: 'c', fecha: '2026-12-31', monto: 7, tipo: 'sueldo' }]).pop(), { key: '2027-0', monto: 7 });
  assert.equal(logic.conUltimoCobro(tramos, []), tramos);
});

test('mejorSueldoSemestre: el aguinaldo es la mitad del mejor sueldo del semestre', async () => {
  const logic = await import('./logic.js');
  const t = [{ key: '2026-0', monto: 900 }, { key: '2026-3', monto: 1000 }, { key: '2026-6', monto: 1200 }, { key: '2026-11', monto: 1500 }];
  assert.equal(logic.mejorSueldoSemestre(t, 2026, 6), 1000, 'julio: ene-jun');
  assert.equal(logic.mejorSueldoSemestre(t, 2027, 0), 1500, 'enero: jul-dic');
  const p = logic.buildProjection([], 14, t, 0, null, { year: 2026, month: 5 });
  assert.equal(p.find((x) => x.key === '2026-6').aguinaldo, 500);
  assert.equal(p.find((x) => x.key === '2027-0').aguinaldo, 750);
});

test('los ingresos extra cuentan para el mejor sueldo del aguinaldo', async () => {
  const logic = await import('./logic.js');
  const t = [{ key: '2026-0', monto: 1000 }];
  const extra = { gasto: 'Ingreso extra', monto: 400, fecha: new Date(2026, 3, 15) };
  const p = logic.buildProjection([extra], 8, t, 0, null, { year: 2026, month: 5 });
  assert.equal(p.find((x) => x.key === '2026-6').aguinaldo, 700, '(1000 + 400 de abril) / 2');
  assert.equal(p.find((x) => x.key === '2026-6').ingresos, 1700);
});

test('el aguinaldo de enero usa los cobros del 30/11 aunque haya un sueldo estimado mayor y ya se haya cargado el sueldo siguiente', async () => {
  nueva([
    ['DOLAR_BLUE_CACHE', '1500'],
    ['DOLAR_BLUE_CACHE_TS', String(Date.now())],
    ['SUELDO_SCHEDULE', JSON.stringify([{ key: '2026-6', monto: 4300000 }])]
  ]);
  await logic.agregarCobro({ fecha: '2026-06-30', monto: 1720000, tipo: 'sueldo' });
  await logic.agregarCobro({ fecha: '2026-07-01', monto: 860000, tipo: 'extra', nota: 'Aguinaldo' });
  await logic.agregarCobro({ fecha: '2026-07-30', monto: 1720000, tipo: 'sueldo' });
  await logic.agregarCobro({ fecha: '2026-11-30', monto: 1987555, tipo: 'sueldo' });
  await logic.agregarCobro({ fecha: '2026-11-30', monto: 488000, tipo: 'extra' });
  const fecha = new Date('2026-12-02T15:00:00Z');
  const diciembre = await dashboard.getDashboardData(null, null, fecha);
  assert.equal(diciembre.meses.find((mes) => mes.key === '2027-0').aguinaldo, 1237777.5);
  await logic.agregarCobro({ fecha: '2026-12-31', monto: 1850000, tipo: 'sueldo' });
  await logic.agregarCobro({ fecha: '2026-12-31', monto: 1000000, tipo: 'extra' });
  const tablero = await dashboard.getDashboardData(null, { year: 2027, month: 0 }, new Date('2026-12-31T15:00:00Z'));
  assert.equal(tablero.meses[0].aguinaldo, 1237777.5);
});
