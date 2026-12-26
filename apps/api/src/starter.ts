import type pg from "pg";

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

/** Agrega lo que falte, por título. El contexto de la organización y de la persona ya debe estar fijado en la conexión. */
export async function addStarter(db: pg.ClientBase, tenantId: string, userId: string) {
  let added = 0;
  for (const [title, description, content] of TEMPLATES)
    added += (await db.query(`insert into templates (tenant_id,user_id,title,description,content,published) select $1,$2,$3::text,$4,$5,true
      where not exists (select 1 from templates where tenant_id=$1 and title=$3 and published)`, [tenantId, userId, title, description, content])).rowCount!;
  for (const [name, description, instructions] of ASSISTANTS)
    added += (await db.query("insert into assistants (tenant_id,name,description,instructions) values ($1,$2,$3,$4) on conflict (tenant_id,name) do nothing", [tenantId, name, description, instructions])).rowCount!;
  return added;
}
