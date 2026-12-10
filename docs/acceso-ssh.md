# Acceso SSH por llave pública (una vez por máquina)

Los túneles del `README.md` §6 usan el alias `pos4-dev`, que debe existir en tu `~/.ssh/config`.
Las IPs y usuarios de abajo son **ejemplos**: reemplazalos por los datos reales del servidor.

> En Windows, ejecutá estos comandos desde **Git Bash** (`ssh-copy-id` y `chmod` no existen en PowerShell).

## 1. Generar la llave

```bash
ssh-keygen -t ed25519 -C "usuario@empresa.com"    # Enter = ruta por defecto ~/.ssh/id_ed25519
```

Genera `id_ed25519` (privada, **nunca se comparte**) e `id_ed25519.pub` (pública, va al servidor).

## 2. Copiar la llave pública al servidor

```bash
ssh-copy-id -i ~/.ssh/id_ed25519.pub usuario@IP_SERVIDOR
```

Sin `ssh-copy-id`:

```bash
cat ~/.ssh/id_ed25519.pub | ssh usuario@IP_SERVIDOR \
  'mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys'
```

## 3. Crear el alias `pos4-dev` en `~/.ssh/config`

```
Host pos4-dev
    HostName 192.168.1.100
    User sistemas
    Port 22
    IdentityFile ~/.ssh/id_ed25519
    IdentitiesOnly yes
```

```bash
chmod 700 ~/.ssh && chmod 600 ~/.ssh/config ~/.ssh/id_ed25519
```

## 4. Verificar

```bash
ssh pos4-dev          # debe entrar sin pedir contraseña
ssh -v pos4-dev       # detalle: buscar "Offering public key" y "Authenticated to"
```

## 5. Problemas frecuentes

| Error | Qué revisar |
|---|---|
| `Permission denied (publickey)` | La pública está en `~/.ssh/authorized_keys` del servidor, el usuario es correcto y los permisos del servidor son `700 ~/.ssh` y `600 authorized_keys` |
| `Bad permissions` | `chmod 700 ~/.ssh && chmod 600 ~/.ssh/config ~/.ssh/id_ed25519` |
| Túnel: `Address already in use` | Quedó un `ssh` zombi: `Get-Process ssh \| Stop-Process` (PowerShell) y volver a abrir |

Para revocar el acceso, borrá la línea de tu llave en `~/.ssh/authorized_keys` del servidor.
