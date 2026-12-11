# PRD 01: Inicio de sesión

Documento sintético de prueba. No contiene datos reales de clientes.

## Objetivo

Permitir que el afiliado ingrese al portal SGD con su usuario y clave, con bloqueo tras cinco intentos fallidos.

## Flujo principal

1. El afiliado abre la página de ingreso.
2. Escribe su usuario y su clave.
3. El sistema valida las credenciales contra el directorio corporativo.

```markdown
# Esto no es un encabezado: está dentro de un bloque de código
```

## Bloqueo de cuenta

Después de cinco intentos fallidos la cuenta queda bloqueada durante quince minutos y se registra un evento de auditoría.

## Recuperación de acceso

El afiliado solicita un enlace de recuperación; el enlace vence en treinta minutos y se envía al correo registrado.
