# Firebase Functions de ControlCash

Backend serverless de ControlCash. Usa Firebase Functions v2, Firebase Admin y
Node.js 24.

## Functions disponibles

### `validateRegistrationEmail`

Blocking function de Firebase Authentication que consulta
`registrationAllowlist` antes de crear una cuenta con correo o Google. Solo
permite documentos con `email` normalizado y `enabled: true`. No modifica el
inicio de sesión de cuentas existentes.

Requiere Authentication con Identity Platform y proteger la lista contra
escrituras de clientes. Consulta la [guía de registro](../docs/registration-access.md)
para administrar permisos, integrar las reglas y activar el trigger.

### Conexión OAuth de Gmail

La autorización de Gmail usa el modelo OAuth por código. El navegador obtiene
un código de un solo uso con Google Identity Services y `connectGmail` lo
intercambia desde el backend por tokens de acceso y renovación.

Funciones del flujo:

- `getGmailConnectionStatus`: indica si el usuario ya conectó Gmail y entrega
  el client ID público requerido por Google Identity Services.
- `connectGmail`: valida el origen, intercambia el código, comprueba que Gmail
  corresponda al usuario autenticado y guarda la credencial renovable.
- `disconnectGmail`: revoca la autorización en Google y elimina la credencial.

En iOS, Google Sign-In entrega un `serverAuthCode` y la misma `connectGmail`
recibe `platform: "ios"`. El intercambio usa un redirect URI vacío, como exige
el flujo de acceso offline de Google para iOS. La conexión pertenece al UID de
Firebase y se comparte entre web, iOS y el scheduler.

El refresh token nunca se devuelve al navegador. Se cifra con AES-256-GCM y se
guarda en el documento interno:

```text
gmailOAuthConnections/{uid}
```

Las funciones de Gmail renuevan automáticamente el access token y mantienen
solamente una copia temporal en memoria. Un `403` de Gmail no elimina la
conexión; únicamente un refresh token revocado o vencido solicita una nueva
autorización.

### `getGmailEmails`

Callable autenticada de solo lectura para listar los correos recibidos durante
las ultimas 24 x N horas. Valida `days` en el rango entero 1-60 y devuelve
remitente, asunto y fecha de recepcion. Pagina internamente hasta 500 mensajes y
marca `truncated: true` si existen mas resultados.

Antes de responder, carga las reglas activas del usuario desde:

```text
users/{uid}/gmailFilterRules/{ruleId}
```

Si no hay reglas activas validas devuelve todos los correos del periodo. Si las
hay, devuelve solamente las coincidencias y agrega `matchedRule` a cada correo.
Las reglas se evaluan por prioridad ascendente; en un empate se favorece asunto
exacto, luego remitente exacto y finalmente el ID de la regla.

Entrada:

```json
{
  "days": 2
}
```

### `getGmailEmailHtml`

Callable autenticada que recupera bajo demanda el cuerpo HTML de un mensaje. Si
el correo solo contiene texto plano, devuelve una representacion HTML escapada.
La interfaz lo presenta dentro de un iframe aislado y sin cargar recursos
externos.

### `importGmailCreditCardTransactions`

Callable autenticada que importa compras encontradas en Gmail.

Entrada:

```json
{
  "maxResults": 25,
  "query": "consulta opcional de Gmail"
}
```

La Function valida `request.auth`, renueva el token de Gmail en el backend,
comprueba que el correo corresponda al usuario autenticado y limita
`maxResults` al rango permitido.

Respuesta estable:

```json
{
  "scanned": 10,
  "imported": 2,
  "skipped": 8,
  "errors": []
}
```

Cada mensaje se procesa de manera independiente. Un mensaje no compatible no
cancela el lote completo.

### `importGmailExpenseTransactions`

Callable autenticada que aplica las reglas activas de Gmail, recupera el cuerpo
de cada correo coincidente, extrae monto, moneda, fecha y comercio, y crea una
transaccion con `type: "expense"`.

Entrada:

```json
{
  "days": 2,
  "maxResults": 50,
  "previewOnly": false,
  "items": [
    {
      "gmailMessageId": "id del correo revisado",
      "categoryId": "id de una categoria de gasto activa"
    }
  ]
}
```

`days` acepta enteros entre 1 y 60. `maxResults` es opcional, usa 50 por defecto
y se limita a 100. La importacion requiere al menos una regla activa y una
asociacion valida:

- Tarjeta: `paymentMethod: "credit"` y `cardId`.
- Cuenta: `paymentMethod: "debit"` y `accountId`.

Tambien requiere al menos una categoria activa con `type: "expense"`. La
Function recupera esas categorias directamente desde
`users/{uid}/categories`; el frontend no envia ni decide la lista permitida.

La categoria se resuelve en este orden:

1. Primera regla activa que coincida desde
   `users/{uid}/gmailCategoryRules`, ordenada por prioridad ascendente.
2. Si no coincide una regla, la IA puede sugerir una categoría únicamente con consentimiento vigente y el indicador global habilitado. Solo se envían nombre del comercio y etiquetas numeradas de categorías; jamás correos, datos de tarjeta, cuenta, identificadores, importes o fechas. Confianza media/baja exige revisión manual, mientras que una respuesta ambigua, un fallo o una cuota agotada deja el gasto pendiente. Una transaccion no
se escribe si no tiene un `categoryId` valido. Para la importacion definitiva,
el frontend envia exclusivamente los correos revisados junto con la categoria
elegida para cada uno. La Function comprueba que todos sigan dentro del periodo,
coincidan con una regla y usen una categoria de gasto activa antes de iniciar
las escrituras.

La escritura automatica solo ocurre cuando un parser especifico de banco
devuelve confianza alta. Actualmente se reconocen:

- BBVA: remitente `procesos@bbva.com.pe`, asunto de consumo y campos etiquetados
  de comercio, monto, moneda, fecha, hora y ultimos cuatro digitos.
- BCP: remitente `notificaciones@notificacionesbcp.com.pe`, asunto de consumo y
  filas de total, tipo de operacion, fecha y hora, tarjeta, empresa y numero de
  operacion.
- SIP: se activa cuando la regla de filtrado que coincidió tiene `bank: "SIP"`
  o mediante su remitente y asunto oficiales. Reconoce `Tarjeta Titular`,
  `Establecimiento`, `Monto` y `Fecha de operación`. El número de operación es
  opcional porque no aparece en las plantillas observadas. Si falta un campo
  crítico devuelve `missing-fields` y no permite la importación automática.

- Scotiabank: remitente `alertas@scotiabank.com.pe` y asunto exacto
  `Notificación de Consumo - Scotiabank`. Reconoce la frase de consumo
  confirmado con últimos cuatro dígitos, importe, moneda, comercio, día/mes y
  hora. Si no hay año, lo infiere de la recepción de Gmail en Lima, incluido el
  cambio de año; rechaza fechas incoherentes, importes ambiguos, avisos no
  compatibles y plantillas incompletas. No requiere número de operación.

El parser generico sigue disponible como diagnostico, pero sus resultados se
marcan `needs-review` y no crean transacciones.

Con `previewOnly: true`, la misma callable ejecuta el filtrado, comprueba la
asociacion y los duplicados, y extrae los datos sin escribir en Firestore. La
respuesta incluye `previews` con el correo, la transaccion preparada, la
categoria y uno de estos estados: `ready`, `duplicate`, `missing-association`,
`needs-review`, `needs-category-review`, `category-classification-error`,
formato incompleto/no compatible o error de lectura. La vista Correos usa este
modo para mostrar exactamente qué se importaría.

### `syncGmailExpensesScheduled`

Funcion programada que ejecuta el mismo importador en el backend todos los
dias a las 12:30, 16:00, 19:00, 21:00 y 23:30, en la zona horaria
`America/Lima`. No requiere que la aplicacion web o movil este abierta.

Los horarios se reparten entre dos tareas de Cloud Scheduler que llaman a la
misma funcion, sin duplicar el importador:

- `firebase-schedule-syncGmailExpensesScheduled-us-central1`: cron
  `0 16,19,21 * * *`, administrado por Firebase y declarado en `index.js`.
- `controlcash-sync-gmail-half-hour`: cron `30 12,23 * * *`, administrado
  directamente en Cloud Scheduler, proyecto `controlcash-5d66f`, region
  `us-central1`. Conserva el destino HTTP, autenticacion OIDC, cuenta de servicio,
  audiencia y politica de reintentos de la tarea anterior.

La segunda tarea no se crea automaticamente al desplegar Functions. Debe
conservarse al modificar o recrear la infraestructura. Una sola expresion cron
con listas de minutos y horas produciria ejecuciones adicionales no deseadas.

En cada ejecucion consulta una ventana movil de 24 horas para cada documento
con estado `connected` en `gmailOAuthConnections`. El solapamiento entre
ejecuciones es intencional: `gmailMessageId` y el ID determinista de la
transaccion evitan duplicados.

La sincronizacion automatica solo escribe correos que tengan:

- Parser bancario especifico con confianza alta.
- Tarjeta o cuenta asociada mediante una regla activa.
- Categoria asignada por una regla del usuario o por IA con confianza alta y consentimiento vigente.

Los correos ambiguos, incompletos o sin categoria válida no se
importan y permanecen disponibles para revision desde la vista Correos. Cada
conexion conserva `lastSyncAt`, `lastSyncStatus`, `lastSyncResult`,
`lastSyncError` y `lastSuccessfulSyncAt` para diagnostico.

## Notificaciones push

- `registerPushDevice`: registra o actualiza el token FCM de un dispositivo
  autenticado.
- `unregisterPushDevice`: elimina la asociación del dispositivo al cerrar
  sesión, siempre que pertenezca al usuario autenticado.

Los dispositivos se guardan en la colección interna:

```text
pushDevices/{deviceId}
```

Los iPhone y iPad que se registran con `scheduledGmailSync: true` reciben un
aviso al terminar cada sincronización programada de su conexión Gmail, incluso
si no hay gastos nuevos o la ejecución devuelve un error. El aviso muestra el
saldo total de los presupuestos activos del mes en `America/Lima`. El cálculo
sigue la vista Presupuestos de iOS y usa los gastos no recurrentes registrados
en las categorías presupuestadas, incluidas las compras con tarjeta. También
indica cuántas transacciones se registraron, cuántas siguen pendientes de
registro y cuántas de las registradas quedaron sin categoría o tienen origen
de clasificación `ai`. Las pendientes son transacciones detectadas con
confianza alta en la ventana de 24 horas que siguen sin registrarse al terminar.
Los gastos sin categoría de regla o IA válida quedan pendientes en Correos. En Transacciones, el filtro Clasificación → IA
permite identificar movimientos existentes con ese origen registrado. El aviso
indica si los resultados son parciales. Al tocarlo se abre Correos. APNs agrupa
reintentos de la misma ejecución para ese usuario.

Los dispositivos registrados sin esa preferencia reciben un aviso agrupado
cuando una importación manual o programada guarda gastos nuevos. El texto de
las notificaciones omite comercios, importes individuales y contenido de
correos. Los fallos de envío se registran en Cloud Logging. Los tokens que FCM
informa como inválidos o no registrados se eliminan automáticamente.

## Reglas de filtrado

Cada regla permite configurar remitentes exactos o dominios y uno de estos dos
modos de asunto:

- Asunto exacto, ignorando mayusculas y espacios repetidos.
- Coincidencia por alguna palabra o frase, con exclusiones opcionales.

El modo por palabras ignora mayusculas y acentos. Una regla puede asociarse con
una tarjeta o cuenta activa del mismo usuario. Si la asociacion deja de existir,
el correo aun coincide, pero la Function devuelve la asociacion como invalida y
no expone su ID como utilizable.

## Flujo

```text
Web: Google Identity Services entrega un código de un solo uso
  -> connectGmail intercambia y cifra el refresh token
  -> Firebase callable autenticada renueva el access token
  -> verificación del perfil de Gmail
  -> listado y lectura de mensajes
  -> parser especifico BBVA o BCP de confianza alta
  -> asociación configurada en la regla
  -> regla de categoria o seleccion manual
  -> escritura idempotente en Firestore
```

## Configuración OAuth

1. Crea en el mismo proyecto de Google Cloud un cliente OAuth 2.0 de tipo
   `Aplicación web`.
2. Agrega como orígenes JavaScript autorizados `http://localhost:5173` y el
   dominio HTTPS donde se publica el frontend.
3. Habilita Gmail API y configura la pantalla de consentimiento. Para evitar
   que los refresh tokens de Gmail venzan cada siete días, publica la pantalla
   en modo producción cuando corresponda.
4. Guarda el client ID como parámetro no secreto de Functions en
   `functions/.env.controlcash-5d66f`:

```dotenv
GOOGLE_OAUTH_CLIENT_ID=000000000000-example.apps.googleusercontent.com
```

5. Registra el client secret y una clave aleatoria de 32 bytes en Secret
   Manager:

```bash
firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_SECRET
openssl rand -base64 32
firebase functions:secrets:set GMAIL_TOKEN_ENCRYPTION_KEY
```

En el último comando pega el valor generado por OpenSSL. La clave no debe
guardarse en `.env`, Git ni Firestore. Si se cambia después de conectar
usuarios, sus tokens anteriores ya no podrán descifrarse y deberán volver a
autorizar Gmail.

La transacción se escribe en:

```text
users/{uid}/transactions/gmail_{gmailMessageId}
```

El ID determinista y la transacción de Firestore impiden que dos
sincronizaciones cercanas creen duplicados para el mismo mensaje.
Ademas, el importador consulta `gmailMessageId` antes de procesar para detectar
transacciones antiguas que no usen el ID determinista.

Los gastos nuevos conservan estos metadatos:

```text
source: gmail
gmailMessageId
gmailThreadId
gmailReceivedAt
gmailFilterRuleId
gmailParserId
gmailParserVersion
gmailBankOperationId
gmailTransactionTime
gmailCategorySource
gmailCategoryConfidence
gmailCategoryRuleId
gmailCategoryModel
```

El origen actual también se guarda en `categorySource` (`manual`, `rule`, `ai`).
Confirmar una categoría sugerida por una regla conserva su origen y nombre;
elegir una categoría diferente registra origen manual. La confirmación queda
separada en `gmailCategoryReviewed`. La confianza original de IA se conserva;
una confirmación explícita permite importar una sugerencia de confianza baja
sin convertir su origen en manual. El uso de IA requiere consentimiento vigente y configuración de producción.

## Parsers

La importacion de gastos usa `gmailBankExpenseParsers.js`:

- `bbva-card-consumption`: parser activo para consumos BBVA.
- `bcp-card-consumption`: parser activo para consumos BCP.
- `sip-card-consumption`: parser SIP seleccionado por el campo `bank` de la
  regla de correo.
- Cada formato valida remitente, asunto y todos sus campos obligatorios antes de
  devolver confianza alta.

`gmailExpenseParser.js` conserva un extractor generico como diagnostico para
formatos todavia no soportados. La importacion nunca escribe esos resultados.

El importador anterior de tarjetas mantiene su lógica separada en
`gmailParsers.js`:

- `EmailParser`: interfaz común.
- `GenericProvisionalEmailParser`: extracción provisional de PEN/USD.
- `BBVAEmailParser`: placeholder inactivo.
- `BCPEmailParser`: placeholder inactivo.
- `ScotiabankEmailParser`: placeholder inactivo.

Estos placeholders pertenecen solamente a la callable anterior
`importGmailCreditCardTransactions`; no intervienen en la importacion nueva.

## Archivos

```text
functions/
├── index.js                    Export y logica de las callables
├── gmailBankExpenseParsers.js  Parsers activos de BBVA, BCP y SIP
├── gmailBankExpenseParsers.test.js
│                               Pruebas de formatos bancarios
├── gmailCategoryClassifier.js Reglas y validacion de categorias sugeridas
├── gmailCategoryClassifier.test.js
├── gmailExpenseParser.js       Extraccion provisional de gastos
├── gmailExpenseParser.test.js  Pruebas de monto, fecha y comercio
├── gmailExpensePreview.js      Contrato y estados de la vista previa
├── gmailExpensePreview.test.js Pruebas de preparacion sin escrituras
├── gmailFilterRules.js         Coincidencia y orden de reglas
├── gmailFilterRules.test.js    Pruebas del filtrado configurable
├── gmailMessages.js            Ventana temporal y contenido MIME
├── gmailMessages.test.js       Pruebas de consulta y mensajes
├── openAiCategoryClassifier.js Clasificador opcional, protegido por consentimiento y cuota
├── openAiCategoryClassifier.test.js
├── gmailParsers.js             Parsers y seleccion de tarjeta
├── gmailParsers.test.js        Pruebas puras sin servicios reales
├── testFixtures/               HTML minimo y anonimizado de BBVA y BCP
├── package.json                Scripts y dependencias
└── .eslintrc.js                Configuracion de ESLint
```

Los archivos EML originales no se almacenan en el repositorio.

## Desarrollo y verificación

Desde esta carpeta:

```bash
npm install
npm run lint
npm test
npm run serve
```

Las pruebas no llaman Gmail ni Firestore reales.

## Despliegue

No se despliega automáticamente desde este repositorio. Cuando corresponda:

```bash
firebase deploy --only functions
```

El entorno remoto debe conservar las Functions documentadas en este archivo,
incluida la sincronizacion programada.

## Configuración externa

- Gmail API debe estar habilitada en el proyecto de Google Cloud.
- `GoogleService-Info.plist` de iOS debe pertenecer al mismo proyecto Firebase.
- Las push requieren que el perfil de firma de iOS incluya `aps-environment`.
  La clave de autenticación APNs del equipo de Apple debe estar cargada en
  Firebase Console para la app `boxell.Control-Cash`.
- Los usuarios deben agregarse como testers si OAuth permanece en modo Testing.
- `GOOGLE_OAUTH_CLIENT_SECRET` y `GMAIL_TOKEN_ENCRYPTION_KEY` deben existir
  en Firebase Secret Manager. Las funciones no requieren ni montan
  `OPENAI_API_KEY`.
- Cloud Scheduler y Pub/Sub son administrados por Firebase al desplegar
  `syncGmailExpensesScheduled`; ningun secreto se guarda en el repositorio.

## Ampliación de formatos

Para agregar otro tipo de correo se requieren entre 3 y 5 ejemplos reales,
idealmente en distintas monedas y variantes. Solo se conservan fixtures mínimos
anonimizados con la estructura necesaria para probar el parser.

## Eliminacion de cuenta (compilacion iOS 3)

`deleteAccount` exige una sesion autenticada en los ultimos cinco minutos y
obtiene el UID exclusivamente de `request.auth.uid`. El cliente reautentica con
su proveedor; para Apple obtiene un codigo nuevo y llama a
`Auth.auth().revokeToken(withAuthorizationCode:)` antes de invocar la funcion.

La funcion marca la eliminacion, bloquea sincronizaciones/escrituras, revoca
Gmail antes de borrar credenciales, elimina recursivamente `users/{uid}` y
`gmailOAuthConnections/{uid}`, elimina `pushDevices` filtrados por ese UID y
finalmente borra Firebase Auth. Los errores no se presentan como exito y se
puede reintentar. `accountDeletions/{uid}` conserva solo una marca tecnica sin
correo, credenciales ni movimientos para bloquear tokens antiguos. Las reglas
`firestore.rules` son parte necesaria de esta proteccion.

Firebase Authentication esta configurado con `signIn.allowDuplicateEmails=true`
para impedir la vinculacion automatica entre proveedores por correo. Las
cuentas conservan UIDs y datos separados. `validateRegistrationEmail` permite
el registro con Apple, incluidas las direcciones privadas que genera Apple.
Los registros con correo o Google siguen sujetos a la lista de acceso.

## Categorización IA opcional

La configuración se comparte por cuenta con iOS y web. En web, Configuración → Categorías de correos presenta el consentimiento explícito y la retirada. El backend expone getGmailAiSettings y setGmailAiConsent, autenticadas; el consentimiento versionado queda en la conexión de Gmail del usuario, no en datos públicos. Desconectar Gmail lo elimina. El máximo inicial es 30 solicitudes por conexión/día Lima, con caché por comercio dentro del lote y sin reintentos del proveedor. GPT-6 Luna, Responses API, store:false, sin herramientas ni datos de respuesta persistente; los errores no incluyen texto de la petición/respuesta. Las etiquetas dudosas requieren revisión y los datos derivados de Gmail se usan únicamente para esa función visible. El servicio permanece deshabilitado por defecto (GMAIL_AI_ENABLED=false). Confirmar los términos de tratamiento del proveedor, ausencia de entrenamiento, requisitos Google OAuth/seguridad y consentimiento/App Store antes de activar. Configurar OPENAI_API_KEY como secreto del proyecto, no en Git, y validar acceso/billing con un caso completamente ficticio. Habilitar únicamente tras desplegar la UI y política de privacidad y verificar la versión iOS o distribuir la actualización de consentimiento. Desplegar las dos callables de configuración y las dos funciones importGmailExpenseTransactions/syncGmailExpensesScheduled sin modificar Scheduler. Nunca cambiar la política de usuarios sin opción de rechazo ni activar consentimiento masivo. Si hay un problema, desactivar GMAIL_AI_ENABLED y desplegar solo estas funciones; reglas y selección manual siguen activas.
