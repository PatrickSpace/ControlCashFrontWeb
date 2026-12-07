# Registro con correos autorizados

`validateRegistrationEmail` es una Firebase Auth blocking function de segunda
generación que se ejecuta en `beforeUserCreated`. Consulta Firestore antes de que
Firebase Authentication guarde una cuenta con correo o Google.

- Correo y contraseña: valida el correo al crear la cuenta.
- Google: valida el correo en el primer acceso que crea una cuenta, tanto desde
  **Ingresar** como desde **Crear cuenta**.
- Apple: el registro está abierto, también con «Ocultar mi correo».
- Cuentas existentes: el inicio de sesión no consulta la lista. Desautorizar un
  correo no bloquea una cuenta que ya existe.
- Para las altas sujetas a la lista, se rechaza el registro si falta el correo,
  no está habilitado o la lista está vacía.
  Si falla Firestore, el registro también falla; nunca se permite por defecto.

No se usa `beforeUserSignedIn` ni una comprobación posterior que cree la cuenta
para borrarla después. La restricción se comparte entre todos los clientes de
Firebase Auth del proyecto. Las altas administrativas mediante Admin SDK o la
consola deben gestionarse como operaciones de confianza, fuera del registro de
la aplicación.

## Administrar permisos en Firestore

En la base de datos predeterminada, crea la colección raíz
`registrationAllowlist`. Añade un documento por correo con estos campos:

```json
{
  "email": "invitado@example.com",
  "enabled": true
}
```

El ID del documento es libre; se recomienda usar el correo para identificarlo y
evitar duplicados. Guarda `email` en minúsculas, sin espacios al inicio ni al
final, y `enabled` como booleano. El correo recibido de Authentication se
normaliza del mismo modo antes de buscarlo. La comparación es por dirección
completa; no se aceptan dominios, comodines ni equivalencias de alias de Gmail.

Para revocar un permiso, cambia `enabled` a `false` o elimina el documento.
Asegúrate de no dejar otro documento habilitado con el mismo correo. No se
consumen permisos al registrarse ni se guardan en caché.

La administración se hace desde Firebase Console o un entorno de confianza con
Admin SDK. La web no lee ni escribe esta colección.

## Proteger la lista

Las reglas de Firestore desplegadas deben impedir que los clientes lean o
modifiquen `registrationAllowlist`. Integra este bloque dentro de
`match /databases/{database}/documents`, conservando las reglas existentes:

```text
match /registrationAllowlist/{document=**} {
  allow read, write: if false;
}
```

Las reglas de Firestore conceden acceso si **cualquier** bloque coincidente lo
permite. Un permiso global como `match /{document=**}` con `allow write: if
request.auth != null` también permitiría modificar esta lista; debe restringirse
para no abarcarla. El Admin SDK de la función accede mediante IAM y no necesita
permisos de cliente.

Este repositorio no contiene las reglas actualmente desplegadas. El fragmento
anterior debe integrarse y verificarse en esas reglas antes de activar el
registro restringido; no reemplaza las reglas de los datos del usuario.

## Activación

El 25 de noviembre de 2026 se activó en `controlcash-5d66f`: Identity Platform
habilitado y `validateRegistrationEmail` desplegada en `us-central1`, registrada
únicamente en `beforeCreate`. Se autorizaron los correos de las 4 cuentas
existentes a petición del administrador. Las reglas remotas ya restringen el
acceso de clientes a `users/{userId}/...`, por lo que la colección raíz de
permisos queda protegida sin modificar esas reglas.

Se verificaron las 4 consultas de permisos, el rechazo de lectura pública de la
lista y un intento real de registro con un correo no autorizado: fue rechazado
sin crear una cuenta. No se configuró ningún trigger `beforeSignIn`.

Para configurar otro entorno o volver a desplegar:

1. Habilita **Firebase Authentication with Identity Platform** en el proyecto.
   Es un requisito de Firebase para las blocking functions; revisa el plan y las
   condiciones del proyecto antes de habilitarlo.
2. Protege la colección y añade los correos que podrán crear cuentas.
3. Desde `Front/`, despliega únicamente la función nueva:

   ```bash
   firebase deploy --only functions:validateRegistrationEmail
   ```

4. En **Authentication > Settings > Blocking functions**, comprueba que
   `validateRegistrationEmail` esté registrada en **Before account creation**.
   Esta validación no debe registrarse en **Before sign in**.
5. Publica el frontend actualizado para mostrar el mensaje de rechazo en español.
   La restricción del servidor se aplica aunque un cliente anterior no muestre
   todavía ese mensaje.

Hasta desplegar y registrar el trigger, el código local no restringe las altas
del proyecto remoto. No se habilita Identity Platform ni se despliega desde las
pruebas automatizadas.

Documentación oficial:
[Auth blocking triggers](https://firebase.google.com/docs/functions/auth-blocking-events).

## Verificación

Pruebas locales sin datos ni servicios reales:

```bash
npm --prefix functions test
npm --prefix functions run lint
node --test src/utils/authErrors.test.js
npm run build
```

Después de activar el trigger, comprueba con cuentas de prueba:

| Caso | Resultado esperado |
| --- | --- |
| Correo habilitado, alta con contraseña | Crea la cuenta |
| Correo no incluido o deshabilitado, alta con contraseña | Rechaza sin crear usuario en Auth |
| Correo habilitado, primer acceso con Google | Crea la cuenta |
| Correo no incluido o deshabilitado, primer acceso con Google | Rechaza sin crear usuario en Auth |
| Primer acceso con Apple y correo privado fuera de la lista | Crea la cuenta |
| Cuenta existente con contraseña, correo fuera de la lista | Inicia sesión |
| Cuenta existente de Google, correo fuera de la lista | Inicia sesión |
| Alta con mayúsculas en el correo permitido | Usa el permiso normalizado |
| Cliente intenta escribir en la lista | Rechazo de reglas de Firestore |
