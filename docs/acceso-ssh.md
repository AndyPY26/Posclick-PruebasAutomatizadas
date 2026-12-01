# Configurar acceso SSH mediante llave pública (una vez por máquina)

> Guía movida desde el README el 2026-11-27. Los túneles del README (Flujo Diario) usan el alias `pos4-dev` que se crea aquí.

Los túneles del paso 1 usan el alias `pos4-dev`, que debe existir en tu `~/.ssh/config`. Esta sección explica cómo crearlo. Las IPs, usuarios y alias de abajo son **ejemplos**: reemplázalos por los datos reales del servidor.

> En Windows, ejecuta estos comandos desde **Git Bash** (`ssh-copy-id` y `chmod` no existen en PowerShell).

## 1. Generar una llave SSH

```bash
ssh-keygen -t ed25519 -C "usuario@empresa.com"
```

Se solicitará:

- **Enter file in which to save the key:** ruta donde se guardará la llave. Se recomienda la predeterminada: `~/.ssh/id_ed25519`.
- **Enter passphrase:** contraseña opcional para proteger la llave privada.

Esto genera dos archivos:

| Archivo | Descripción |
|---|---|
| `id_ed25519` | Llave privada. **Nunca debe compartirse.** |
| `id_ed25519.pub` | Llave pública. Se copia al servidor. |

## 2. Copiar la llave pública al servidor

```bash
ssh-copy-id -i ~/.ssh/id_ed25519.pub usuario@IP_SERVIDOR
# Ejemplo:
ssh-copy-id -i ~/.ssh/id_ed25519.pub sistemas@192.168.1.100
```

El comando solicita la contraseña del usuario remoto y agrega la llave pública a `~/.ssh/authorized_keys` en el servidor.

**Alternativa manual** (si no se dispone de `ssh-copy-id`):

```bash
cat ~/.ssh/id_ed25519.pub | ssh usuario@IP_SERVIDOR \
  'mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys'
```

## 3. Configurar el archivo `~/.ssh/config`

Crear o editar el archivo:

```bash
nano ~/.ssh/config
```

Agregar:

```
Host servidor-produccion
    HostName 192.168.1.100
    User sistemas
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

| Parámetro | Descripción |
|---|---|
| `Host` | Alias para identificar el servidor. |
| `HostName` | Dirección IP o dominio del servidor. |
| `User` | Usuario remoto. |
| `Port` | Puerto SSH del servidor. |
| `IdentityFile` | Ruta de la llave privada. |
| `IdentitiesOnly` | Fuerza el uso de la llave especificada. |

Guardar los cambios y asegurar los permisos:

```bash
chmod 700 ~/.ssh
chmod 600 ~/.ssh/config
chmod 600 ~/.ssh/id_ed25519
chmod 644 ~/.ssh/id_ed25519.pub
```

## 4. Conectarse al servidor

Con el archivo configurado, basta el alias (ya no hace falta escribir usuario, IP, puerto ni ruta de la llave):

```bash
ssh servidor-produccion
```

## 5. Configurar múltiples servidores

Se pueden registrar varios servidores en el mismo `~/.ssh/config`:

```
Host servidor-produccion
    HostName 192.168.1.100
    User sistemas
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes

Host servidor-desarrollo
    HostName 192.168.1.101
    User developer
    Port 2222
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes

Host servidor-staging
    HostName staging.empresa.com
    User sistemas
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

```bash
ssh servidor-produccion
ssh servidor-desarrollo
ssh servidor-staging
```

## 6. Verificar la conexión

```bash
ssh -v servidor-produccion     # -v muestra el detalle del proceso de autenticación
```

En el servidor, para ver las llaves públicas instaladas:

```bash
cat ~/.ssh/authorized_keys
```

## 7. Solución de problemas frecuentes

**`Permission denied (publickey)`** — verificar:

- Que la llave pública esté registrada en `authorized_keys`.
- Que se esté usando la llave privada correcta.
- Que el usuario remoto sea correcto.
- Que los permisos de `.ssh` y `authorized_keys` sean adecuados. En el servidor:

  ```bash
  chmod 700 ~/.ssh
  chmod 600 ~/.ssh/authorized_keys
  ```

**`Bad permissions`** — SSH detectó permisos inseguros:

```bash
chmod 700 ~/.ssh
chmod 600 ~/.ssh/config
chmod 600 ~/.ssh/id_ed25519
```

**Verificar qué llave está usando SSH** — con `ssh -v servidor-produccion`, buscar mensajes como:

```
Offering public key: /home/usuario/.ssh/id_ed25519
Authenticated to 192.168.1.100
```

## 8. Consideraciones de seguridad

- Nunca compartir la llave privada (`id_ed25519`); compartir únicamente la pública (`id_ed25519.pub`).
- Usar una passphrase para proteger la llave privada.
- No enviar llaves privadas por correo ni almacenarlas en repositorios Git.
- Para revocar el acceso, eliminar la llave pública correspondiente de `~/.ssh/authorized_keys` en el servidor.
- Mantener permisos restrictivos sobre los archivos SSH.

**Resultado:** una vez completada la configuración, te conectas a los servidores mediante un alias SSH (por ejemplo `pos4-dev`), sin escribir repetidamente credenciales ni parámetros de conexión.
