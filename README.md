# AI Workspace

Plataforma web para que una organización use varios modelos de inteligencia artificial desde un solo lugar, con control de acceso, presupuestos y protección de datos personales. Los modelos se consumen a través de Amazon Bedrock; la creación de imágenes usa Google AI Studio.

De forma predeterminada funciona en **modo simulado**: se puede instalar y probar completa sin cuenta de AWS y sin costo.

## Funciones

**Para cada persona**
- Chat con varios modelos, nivel de razonamiento configurable y respuestas largas que continúan solas.
- Archivos adjuntos: PDF, Word, PowerPoint, Excel, CSV, texto, código e imágenes.
- Cálculo exacto sobre todas las filas de archivos de Excel y CSV.
- Lectura de enlaces y búsqueda en internet, con sus fuentes a la vista. Cada quien la activa o desactiva.
- Descarga de respuestas en Word, PDF y Excel; presentaciones interactivas en HTML y PowerPoint; creación de imágenes.
- Biblioteca de archivos, chats compartidos, plantillas con campos y asistentes por área.

**Para la administración**
- Usuarios, departamentos y modelos permitidos para cada uno.
- Presupuestos por organización, departamento y persona. El costo se reserva antes de llamar al modelo.
- Ocultamiento de datos personales antes de enviarlos a los proveedores (cédula, NIT, teléfono, correo y otros).
- Permiso de internet por persona o para toda la organización.
- Estadísticas, reportes de uso y auditoría.

| Rol | Alcance |
|---|---|
| Root | Administra todo y es el único que ve importes en dinero. Hay uno por organización |
| Administrador | Administra usuarios, modelos y asistentes. Ve el consumo en «consultas» |
| Responsable | Consulta el uso de sus departamentos |
| Miembro | Usa la plataforma y ve su propio consumo |

## Tecnología

- **API:** Node.js 24 (ejecuta TypeScript directamente), Fastify 5, Zod.
- **Web:** Vue 3, Vite, Pinia, Tailwind CSS 4.
- **Datos:** PostgreSQL 17, con aislamiento entre organizaciones mediante seguridad por filas (RLS).
- **Archivos:** disco local o Amazon S3.
- **Pruebas:** Vitest y Playwright.

## Instalación

Requisitos: Node.js 24 o superior, pnpm 9 y PostgreSQL 17.

```bash
git clone https://github.com/chronosedwin8/LLM_Empresarial.git
cd LLM_Empresarial
pnpm install
cp .env.example .env
```

Edita `.env`: reemplaza cada `cambiar` por una contraseña propia y define `ORG_NAME`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`. `PG_ADMIN_URL` es la conexión de un administrador de PostgreSQL y solo se usa al preparar las bases.

```bash
pnpm db:setup   # crea usuarios, bases, tablas y la cuenta Root
pnpm dev        # http://localhost:5173
```

Entra con el correo y la contraseña que definiste. La organización nueva empieza con un presupuesto de USD 20 al mes, que puedes cambiar en **Administración > Presupuestos**.

## Configuración

Todo se define en `.env`. [.env.example](.env.example) explica cada variable.

### Modelos reales

> Con `INFERENCE_MODE=live`, cada respuesta genera costo en tu cuenta de AWS.

1. Crea una clave de API en la consola de Amazon Bedrock y ponla en `AWS_BEARER_TOKEN_BEDROCK`.
2. Cambia `INFERENCE_MODE` a `live` y reinicia.
3. Habilita los modelos en **Administración > Modelos**. Algunos proveedores exigen una autorización previa en AWS.

`pnpm test:live` envía un mensaje corto, facturable, para comprobar la conexión.

### Servicios opcionales

| Servicio | Cómo activarlo |
|---|---|
| Archivos en Amazon S3 | Ejecuta [infra/crear-s3.sh](infra/crear-s3.sh) en AWS CloudShell y copia las variables `S3_*`. `pnpm files:to-s3` copia los archivos existentes |
| Búsqueda en internet | Ejecuta [infra/crear-busqueda.sh](infra/crear-busqueda.sh) en AWS CloudShell y copia las variables `WEB_SEARCH*`. Leer enlaces no la necesita |
| Creación de imágenes | Pon una clave de Google AI Studio en `GEMINI_API_KEY` |
| Identidad de la organización | `pnpm brand:import` toma logos, membrete y plantilla de una carpeta. Sin ella se usa un estilo neutro |

## Comandos

| Comando | Uso |
|---|---|
| `pnpm dev` | API y web en desarrollo |
| `pnpm db:migrate` | Aplica las migraciones pendientes. Haz antes una copia de la base |
| `pnpm starter:add` | Agrega los asistentes y plantillas iniciales que falten |
| `pnpm root:set` | Cambia la cuenta Root (ver [set-root.ts](apps/api/scripts/set-root.ts)) |
| `pnpm typecheck` | Revisa los tipos |
| `pnpm test` | Pruebas de la API |
| `pnpm test:e2e` | Compila la web y la prueba en Microsoft Edge |

Las pruebas usan la base `aiworkspace_test` y nunca llaman a los modelos reales.

## Producción

La API puede servir también la web compilada:

```bash
pnpm build
WEB_DIST=/ruta/absoluta/apps/web/dist pnpm --filter api start
```

- Publica la aplicación detrás de un proxy con HTTPS y pon esa dirección en `APP_ORIGIN`. Así la cookie de sesión solo viaja cifrada.
- En Amazon EC2, S3 y la búsqueda pueden usar el rol de la instancia, sin claves en `.env`.
- Programa copias de seguridad de PostgreSQL y de los archivos.

## Estructura

```
apps/api/
  src/gateway/    conexión con los modelos y costos
  src/tools/      cálculo, lectura de páginas y búsqueda
  src/files/      extracción, almacenamiento y biblioteca
  src/export/     Word, PDF y Excel
  src/slides/     presentaciones
  src/routes/     rutas de la API
  migrations/     esquema de la base y catálogo de modelos
  test/           pruebas de la API
apps/web/
  src/            interfaz
  e2e/            pruebas de navegador
infra/            scripts para preparar AWS
```

## Seguridad y privacidad

- Nunca subas `.env`, la carpeta `data/` ni datos de clientes. Git ya los ignora, salvo que los fuerces.
- La detección de datos personales es automática y no es infalible: no reconoce nombres propios, salvo los que agregue el administrador, ni revisa imágenes o PDF escaneados.
- Los modelos pueden equivocarse. Verifica las cifras y fuentes antes de tomar decisiones.
