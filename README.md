# ControlCash Web y Firebase Functions

Este repositorio contiene el frontend web de ControlCash y el backend basado en
Firebase Functions.

## Estructura

```text
Front/
├── src/                 Aplicación web Vue 3
├── functions/           Firebase Functions y pruebas del importador de Gmail
├── docs/                Documentación funcional y especificaciones
├── firebase.json        Configuración de Firebase
├── .firebaserc          Alias local del proyecto Firebase
└── package.json         Scripts y dependencias del frontend
```

## Frontend web

El frontend utiliza Vue 3 y Vite. La pestaña **Correos** permite autorizar Gmail,
consultar una ventana movil de 1 a 60 dias, configurar reglas de filtrado por
usuario, previsualizar la categoria del gasto y revisar el HTML de cada correo
en un iframe aislado. En **Configuración > Categorías de correos** se definen
coincidencias deterministas por comercio; si ninguna coincide, se selecciona
la categoría manualmente. La IA es opcional y está desactivada por defecto. Solo puede activarse con consentimiento separado cuando el servicio esté configurado.

Comandos habituales:

```bash
npm install
npm run dev
npm run build
```

Consulta `package.json` para conocer todos los scripts disponibles.

## Firebase Functions

El código está en [functions/](functions/) y tiene su propia documentación en
[functions/README.md](functions/README.md).

Entre las funciones disponibles se encuentran:

```text
validateRegistrationEmail
getGmailEmails
getGmailEmailHtml
importGmailCreditCardTransactions
importGmailExpenseTransactions
```

Las Functions `helloControlCash` y `createTransactionFromAudio` fueron retiradas
del codigo y del entorno remoto.

## Firestore

Los datos de cada usuario se almacenan debajo de:

```text
users/{uid}/accounts
users/{uid}/cards
users/{uid}/categories
users/{uid}/transactions
users/{uid}/budgets
users/{uid}/gmailFilterRules
users/{uid}/gmailCategoryRules
```

Las transacciones importadas por Gmail conservan `gmailMessageId` y utilizan un
documento determinista para mantener la escritura idempotente.

La aplicación web usa Firestore Lite y realiza lecturas puntuales al abrir cada
pantalla. No utiliza `onSnapshot` ni listeners en tiempo real. El botón
**Actualizar data** de la barra superior vuelve a consultar manualmente todas
las colecciones del usuario.

## Seguridad

- Las altas con correo o Google requieren un correo habilitado en
  `registrationAllowlist`. Las altas con Apple y los inicios de sesión de cuentas
  existentes no consultan esa lista. Consulta
  la [configuración y activación](docs/registration-access.md).
- No versionar access tokens, credenciales ni secretos OAuth.
- Los access tokens de Gmail llegan desde la sesión activa de iOS.
- Toda callable debe validar `request.auth`.
- No registrar tokens ni cuerpos completos de emails.
- No usar datos reales de Firestore en pruebas automatizadas.

## Documentación adicional

- [Especificación de iOS](docs/ios-controlcash-spec.md)
- [Firebase Functions](functions/README.md)

## Presupuestos mensuales compartidos

Cada categoría tiene un único límite mensual que se aplica a todos los periodos,
incluidos los anteriores. El consumo se calcula con los gastos del mes consultado.
Los antiguos campos `month` y `year` se ignoran. Si existen copias de una categoría,
se utiliza la configuración editada más recientemente, sin sumar sus límites;
al editar o eliminar se actualizan o eliminan sus copias de forma atómica.

## Filtros de vista previa de correos

La vista previa permite mostrar todos los correos, transacciones sin categoría
válida o sugerencias originales de IA con confianza baja (`category.source: ai`,
`category.confidence: low`). No se usa la confianza del parser bancario. Las
selecciones manuales actualizan el filtro sin categoría; los filtros no borran
selecciones ni cambian el lote de importación. El botón y la confirmación
indican que se importan todas las transacciones preparadas, incluidas las ocultas.

## Origen de clasificación de transacciones

La columna Clasificación y su filtro distinguen IA, Manual y Regla por nombre,
mostrando la confianza de IA o el nombre de la regla cuando están registrados.
`categorySource` guarda el origen actual (`ai`, `manual`, `rule`); los registros
anteriores se leen desde `gmailCategorySource` (`user` equivale a Manual).
Sin información identifica registros sin evidencia suficiente: no se infiere
el origen por el texto ni por las reglas actuales. Las revisiones antiguas sin
origen actual explícito también pueden ser ambiguas.

Cambiar una categoría manualmente actualiza el origen sin borrar los metadatos
originales de Gmail; editar monto o descripción conserva la clasificación.
Al importar, el backend vuelve a evaluar las reglas y conserva su origen si el
usuario mantiene la categoría sugerida. Una categoría diferente se registra
como Manual. Una confirmación se registra separadamente como revisada.
