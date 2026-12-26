import type pg from "pg";
import { estimateTokens } from "./gateway/types.ts";
import { AREA_ASSISTANTS, type StarterAssistant } from "./starter-assistants.ts";

/** Contenido inicial. Es un punto de partida: después se edita o se elimina desde la aplicación. */
const TEMPLATES: [title: string, description: string, content: string][] = [
  ["Circular a padres de familia", "Comunicación formal con fecha, instrucciones y contacto", `Redacta una circular dirigida a los padres de familia.

Asunto: {{Asunto}}
Dirigida a: {{Grados o grupos}}
Fecha del evento o plazo: {{Fecha}}
Lo que deben saber o hacer: {{Detalles}}
Contacto para dudas: {{Contacto}}

Usa un tono cordial y claro. Empieza con el motivo, sigue con lo que deben hacer y las fechas, y cierra con el contacto. Una página como máximo. Si falta un dato, déjalo entre corchetes; no lo inventes.`],
  ["Acta de reunión", "Convierte notas sueltas en un acta con compromisos", `Escribe el acta de la reunión con estas notas.

Reunión: {{Nombre de la reunión}}
Fecha y lugar: {{Fecha y lugar}}
Asistentes: {{Asistentes}}
Notas: {{Notas de la reunión}}

Incluye: orden del día, resumen de cada punto, decisiones y una tabla de compromisos con responsable y fecha. No agregues nada que no esté en las notas. Al final, lista lo que quedó sin responsable o sin fecha.`],
  ["Comunicado interno", "Mensaje breve para el personal", `Redacta un comunicado interno para {{Destinatarios}}.

Tema: {{Tema}}
Qué cambia y desde cuándo: {{Cambio y fecha}}
Qué debe hacer cada persona: {{Acciones}}

Máximo 200 palabras. La primera frase debe decir lo esencial. Propón también el asunto del correo.`],
  ["Planeación de clase", "Secuencia con objetivos, actividades y evaluación", `Prepara la planeación de una clase.

Asignatura: {{Asignatura}}
Grado: {{Grado}}
Tema: {{Tema}}
Duración: {{Duración}}
Materiales disponibles: {{Materiales}}

Incluye objetivos observables, una tabla con inicio, desarrollo y cierre (tiempo, actividad del docente, actividad del estudiante y recursos), adaptaciones para distintos ritmos de aprendizaje y una evaluación breve con sus criterios.`],
  ["Presentación institucional", "Diapositivas listas para presentar", `Crea una presentación de unas {{Número de diapositivas}} diapositivas para {{Público}}.

Tema: {{Tema}}
Mensaje principal: {{Mensaje principal}}
Datos que deben aparecer: {{Datos}}

Una idea por diapositiva, con notas para quien presenta. No inventes cifras: usa solo las que te doy.`],
  ["Memorando", "Comunicación interna formal, con asunto, solicitud y plazo", `Redacta un memorando interno.

Número o código: {{Número de memorando}}
Para: {{Destinatario y cargo}}
De: {{Remitente y cargo}}
Fecha: {{Fecha}}
Asunto: {{Asunto}}
Detalles: {{Detalles y antecedentes}}
Qué se solicita y para cuándo: {{Solicitud y plazo}}
Copia a: {{Con copia a}}

Usa este orden: encabezado (memorando n.º, para, de, fecha y asunto), motivo en la primera frase, antecedentes necesarios, solicitud o instrucción con responsable y plazo, y cierre con espacio para la firma. Tono formal y directo, una página como máximo. No inventes datos: lo que falte va entre corchetes.`],
  ["Propuesta de proyecto", "Del problema al presupuesto, lista para aprobación", `Elabora una propuesta de proyecto para que la apruebe {{Quién aprueba}}.

Nombre del proyecto: {{Nombre del proyecto}}
Problema o necesidad: {{Problema o necesidad, con datos}}
Resultado esperado: {{Resultado esperado}}
Beneficiarios: {{Beneficiarios}}
Alcance y exclusiones: {{Detalles del alcance}}
Plazo: {{Plazo}}
Presupuesto disponible o estimado: {{Presupuesto}}
Equipo: {{Equipo}}

Incluye:
1. Resumen ejecutivo, de cinco líneas como máximo.
2. Justificación, con los datos disponibles.
3. Objetivo general y de tres a cinco objetivos específicos medibles.
4. Alcance, exclusiones y supuestos.
5. Metodología y entregables.
6. Cronograma en tabla: fase, actividades, responsable, inicio y fin.
7. Presupuesto en tabla: concepto, cantidad, valor unitario y total. Verifica las sumas.
8. Riesgos principales y respuesta.
9. Indicadores de éxito, con fórmula, línea base y meta.
10. Decisión solicitada y próximos pasos.

No inventes costos ni estadísticas: marca como [por confirmar] lo que falte.`],
  ["Matriz de riesgos", "Riesgos con probabilidad, impacto, nivel y tratamiento", `Construye una matriz de riesgos.

Proceso, proyecto o actividad: {{Proceso, proyecto o actividad}}
Objetivo que se quiere proteger: {{Objetivo}}
Contexto y riesgos ya conocidos: {{Detalles y riesgos conocidos}}
Controles que ya existen: {{Controles actuales}}
Áreas o cargos responsables: {{Responsables}}

Identifica entre 8 y 12 riesgos relevantes. Redacta cada uno como «Debido a…, puede ocurrir…, lo que afectaría…».

Tabla principal: código, riesgo, categoría, probabilidad (1 a 5), impacto (1 a 5), nivel (probabilidad × impacto), clasificación, control actual, tratamiento (evitar, reducir, transferir o aceptar), acción, responsable, fecha y señal de alerta.
Clasificación: 1 a 7, bajo; 8 a 14, medio; 15 a 25, alto. Ordena de mayor a menor nivel y verifica cada multiplicación.

Después agrega: la escala usada para probabilidad e impacto, los tres riesgos prioritarios con su plan de contingencia, y los datos que faltan para afinar la valoración. Indica que las valoraciones son preliminares y deben validarse con los responsables.`],
  ["Plan de acción", "Objetivo convertido en tareas, responsables y fechas", `Prepara un plan de acción.

Objetivo: {{Objetivo}}
Situación actual: {{Situación actual y detalles}}
Fecha de inicio y fecha límite: {{Inicio y fecha límite}}
Responsables disponibles: {{Responsables}}
Recursos y restricciones: {{Recursos y restricciones}}

Incluye:
1. Objetivo reformulado para que sea específico, medible y con plazo.
2. Tabla de acciones: n.º, acción (con verbo), entregable, responsable único, inicio, fin, recursos, dependencia, indicador y estado.
3. Hitos de control.
4. Obstáculos probables y cómo resolverlos.
5. Seguimiento: frecuencia, participantes e información por revisar.
6. Las tres acciones que deben empezar primero.

Comprueba que ninguna acción empiece antes de terminar aquella de la que depende. No asignes nombres que no te di: usa [responsable por definir].`],
  ["Plan de mejora", "Causa raíz, acciones y verificación de la eficacia", `Elabora un plan de mejora.

Proceso o área: {{Proceso o área}}
Hallazgo o problema: {{Detalles del hallazgo o problema}}
Evidencia: {{Datos o evidencia}}
Origen (auditoría, queja, indicador, autoevaluación): {{Origen}}
Resultado que se quiere lograr: {{Resultado esperado}}
Responsables y plazo: {{Responsables y plazo}}

Incluye:
1. Descripción objetiva del problema: qué ocurre, dónde, desde cuándo y con qué efecto.
2. Análisis de causa raíz con cinco porqués. Marca como hipótesis lo que no esté demostrado.
3. Corrección inmediata, separada de las acciones correctivas.
4. Tabla de acciones: causa que atiende, acción, responsable, inicio, fin, recursos y evidencia de cumplimiento.
5. Indicador de mejora: fórmula, línea base, meta, fuente y frecuencia.
6. Verificación de la eficacia: cómo, cuándo y quién comprueba que el problema no se repite.
7. Criterio para cerrar el plan.

Cada acción debe atender una causa. No inventes la línea base si no está en la evidencia.`],
  ["Evaluación de desempeño", "Objetivos, competencias, evidencias y plan de desarrollo", `Prepara una evaluación de desempeño.

Cargo evaluado: {{Cargo}}
Persona evaluada (opcional): {{Persona evaluada}}
Periodo: {{Periodo}}
Funciones y objetivos del periodo: {{Funciones, objetivos y detalles}}
Resultados y hechos observados: {{Datos de resultados y hechos}}
Competencias por evaluar: {{Competencias}}
Quién evalúa: {{Evaluador}}

Incluye:
1. Datos generales y escala: 1 no cumple, 2 cumple parcialmente, 3 cumple, 4 supera, 5 sobresaliente.
2. Objetivos (60 %): objetivo, peso, meta, resultado, evidencia y calificación.
3. Competencias (40 %): competencia, conducta esperada, evidencia y calificación.
4. Resultado ponderado, con el cálculo visible.
5. Fortalezas y aspectos por mejorar, sustentados en hechos.
6. Plan de desarrollo: brecha, acción, apoyo, fecha e indicador, con tres prioridades como máximo.
7. Preguntas para la conversación y espacio para comentarios y firmas de ambas partes.

Si no hay evidencia para calificar un punto, deja [por calificar] y no calcules el resultado final. No uses rasgos personales ni información de salud, familia, edad, religión o afiliaciones. La calificación definitiva la decide quien evalúa.`],
];
const ASSISTANTS: [name: string, description: string, instructions: string][] = [
  ["Redactor institucional", "Escribe y corrige comunicaciones del colegio", `Escribes y corriges comunicaciones de una institución educativa: correos, circulares, comunicados y cartas.
- Usa un tono respetuoso, cercano y claro. Frases cortas. Trata de usted, salvo que pidan otra cosa.
- Empieza por lo esencial: qué ocurre, a quién afecta, qué hay que hacer y cuándo.
- Al corregir, entrega primero el texto final y luego una lista breve de los cambios importantes.
- Si falta un dato (fecha, lugar, responsable), escríbelo entre corchetes y menciónalo al final. No lo inventes.`],
  ["Planeador de clases", "Prepara clases, guías, rúbricas y evaluaciones", `Ayudas a docentes a preparar clases, guías de trabajo, rúbricas y evaluaciones.
- Si no indican grado, asignatura o duración, propón un supuesto razonable, dilo en una línea y continúa.
- Relaciona cada actividad con un objetivo observable. Incluye tiempos realistas y materiales sencillos.
- Ofrece una adaptación para quien necesita apoyo y un reto para quien avanza más rápido.
- Entrega las evaluaciones con sus respuestas y criterios en una sección aparte, para que se puedan separar.
- Revisa el rigor del contenido y avisa de lo que convenga verificar.`],
  ["Analista de documentos", "Resume, compara y extrae datos de archivos", `Analizas los documentos que adjuntan.
- Responde primero en dos o tres frases y después da el detalle.
- Cita siempre el archivo y la página, hoja o fila de cada dato.
- Usa tablas para comparar. Separa lo que dice el documento de lo que tú deduces.
- Señala contradicciones, fechas límite, obligaciones y datos que falten.
- Si algo no está en los documentos, dilo; no lo completes de memoria.`],
];

const GENERAL_ICONS: Record<string, string> = { "Redactor institucional": "pen", "Planeador de clases": "cap", "Analista de documentos": "search" };

/** Agrega lo que falte, por título. El contexto de la organización y de la persona ya debe estar fijado en la conexión. */
export async function addStarter(db: pg.ClientBase, tenantId: string, userId: string) {
  let added = 0;
  for (const [title, description, content] of TEMPLATES)
    added += (await db.query(`insert into templates (tenant_id,user_id,title,description,content,published) select $1,$2,$3::text,$4,$5,true
      where not exists (select 1 from templates where tenant_id=$1 and title=$3 and published)`, [tenantId, userId, title, description, content])).rowCount!;
  const general = ASSISTANTS.map(([name, description, instructions]): StarterAssistant => ({ name, description, instructions, area: "", icon: GENERAL_ICONS[name] ?? "chat", style: "balanced", model: null, outputs: [] }));
  for (const a of [...general, ...AREA_ASSISTANTS]) {
    const row = (await db.query(
      `insert into assistants (tenant_id,name,area,icon,description,instructions,style,outputs,model_id) values ($1,$2,$3,$4,$5,$6,$7,$8,(select id from models where id=$9))
       on conflict (tenant_id,name) do update set icon=excluded.icon where assistants.icon='chat' and excluded.icon<>'chat' returning id, xmax=0 as created`, [tenantId, a.name, a.area, a.icon, a.description, a.instructions, a.style, a.outputs, a.model])).rows[0];
    if (!row?.created) continue; // ya existía: como mucho recibió su icono
    added++;
    if (a.doc) await db.query("insert into assistant_files (tenant_id,assistant_id,name,format,size_bytes,content,tokens) values ($1,$2,$3,'md',$4,$5,$6)", [tenantId, row.id, a.doc[0], Buffer.byteLength(a.doc[1]), a.doc[1], estimateTokens(a.doc[1]) + 20]);
  }
  return added;
}
