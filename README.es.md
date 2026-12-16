# Atalaya

[![CI](https://github.com/UwU8858/atalaya/actions/workflows/ci.yml/badge.svg)](https://github.com/UwU8858/atalaya/actions/workflows/ci.yml)
[![Licencia: Apache-2.0](https://img.shields.io/badge/licencia-Apache--2.0-blue.svg)](LICENSE)
[![versión](https://img.shields.io/github/v/release/UwU8858/atalaya?label=versi%C3%B3n)](CHANGELOG.md)
[![node](https://img.shields.io/badge/node-%E2%89%A5%2024-339933.svg)](package.json)

[English](README.md) · **Español**

Un tablero pequeño, que corre en tu propia computadora, para vigilar tus terminales de Claude Code, contestar las que te
esperan y abrir una nueva. Nada sale de tu máquina.

![Una terminal pide permiso y se contesta desde su tarjeta (una demo de 10 segundos con datos inventados)](docs/images/atalaya-answer.png)

> Atalaya es un proyecto independiente y de código abierto. **No** es un producto oficial de Anthropic ni está afiliado o
> respaldado por Anthropic. «Claude» y «Claude Code» son marcas de Anthropic.

## Inicio rápido

**Requiere Node 24 o más nuevo** (`node --version`). macOS y Linux; en Windows usa WSL.

```sh
git clone https://github.com/UwU8858/atalaya.git && cd atalaya && npm ci --ignore-scripts && npm start -- --demo
```

Imprime un enlace: ábrelo. La demo muestra terminales inventadas y nunca toca Claude Code; sus botones solo dicen lo que
harían.

> **Paquete de npm próximamente.** Todavía no está publicado, así que hoy no hay comando `npx`; usa la línea de `git clone`.

![Atalaya en tema claro: los carriles del día, una tarjeta por terminal y el flujo de la elegida](docs/images/atalaya-light.png)

## Vigila tus propias terminales

```sh
npm start                              # todas las terminales de Claude Code de esta computadora
npm start -- --only-under /una/carpeta # solo las iniciadas dentro de esa carpeta
```

Ves **los carriles de tu día** (qué hizo cada terminal y cuándo), **una tarjeta por terminal** y **el flujo** de la elegida: sus
agentes y flujos de trabajo como una línea de tiempo. Español e inglés, claro y oscuro, usable con teclado y lector de
pantalla, en escritorio y celular.

<p>
  <img src="docs/images/atalaya-dark.png" alt="Atalaya en tema oscuro en escritorio" width="62%">
  <img src="docs/images/atalaya-phone.png" alt="Atalaya en tema claro en un celular" width="22%">
</p>

## Contesta tus terminales desde el tablero

Carga el plugin de Atalaya (cinco ganchos pequeños) en las terminales desde las que quieras contestar:

```
/plugin marketplace add UwU8858/atalaya
/plugin install atalaya --marketplace UwU8858/atalaya
```

o, para una sola terminal, `claude --plugin-dir /ruta/a/atalaya/plugin` (`npm start` imprime la línea exacta). Un permiso,
una pregunta o un plan que pida una terminal aparece entonces en su tarjeta. Contesta ahí o en la terminal: **gana la primera
respuesta**. Con Atalaya apagado, la terminal queda intacta. Más en [cómo funciona](docs/how-it-works.md) (en inglés).

**Los ganchos necesitan Node 24 o más nuevo en el `PATH` que ve Claude Code** (`node --version` en la terminal donde corres
`claude`). Sin él no hacen nada: la terminal funciona como siempre y su tarjeta dice «esta terminal no puede contestarse desde
aquí: actualiza Node».

## Abre una terminal

```sh
npm start -- --folder /mis/proyectos
```

Solo dentro de las carpetas que listes, nunca tu carpeta personal. La terminal nueva arranca en modo de permisos `default`.

## Comparar: ¿vale la pena ese repositorio?

Una **oferta** es una propuesta que escribe el plugin [critical-thinking](https://github.com/UwU8858/critical-thinking-claude)
mientras trabajas (no tú ni Atalaya): «encontré un repositorio o skill; ¿lo pruebo contra Claude solo?». Si usas ese plugin,
puede ofrecerte probar un
repositorio o skill que encontró contra Claude solo. Atalaya muestra la oferta, pregunta antes de correr nada (**lo único que
gasta dinero**) y muestra una columna por opción con cuánta confianza merece cada repositorio:
`Consolidado · ★ 1.2k · actualizado hace 2 semanas · MIT`. Atalaya nunca instala nada. [Más](docs/compare.md) (en inglés).

![Comparar: una columna por opción, Claude solo primero](docs/images/atalaya-compare.png)

## Preguntas

**¿Cuesta dinero?** Atalaya es gratis y no manda nada a ningún lado. Lo único que puede gastar dinero es **Comparar**, y solo
después de que pulses «Correr y gastar» en un diálogo que muestra el costo estimado. Vigilar y contestar terminales no cuesta.

**¿Lee mis conversaciones?** Lee lo que Claude Code ya escribe en tu computadora para saber qué hace cada terminal (su
estado, la última línea, los agentes que puso a trabajar) y te lo muestra **a ti**, en `127.0.0.1`. Lo guarda solo en
memoria, nunca lo escribe en disco ni lo manda a otro lado. Un permiso que te piden se muestra con los secretos tapados; el
texto de tus mensajes nunca pasa por los ganchos.

**¿Qué pasa si cierro Atalaya con una terminal esperando?** Nada malo: la terminal te pregunta en su propia ventana, como si
Atalaya nunca hubiera estado. Los ganchos revisan si Atalaya está cada vez y, si está apagado, se hacen a un lado al instante.

## Seguridad en un párrafo

Atalaya escucha solo en `127.0.0.1`, sin opción para escuchar en otro lado. Cada arranque saca una llave aleatoria nueva que
cambias una vez por una cookie `HttpOnly` y `SameSite=Strict`; las peticiones revisan `Host`, `Origin` y un token CSRF; la
página tiene una política de seguridad de contenido estricta y ningún recurso externo. La llave nunca va en una línea de
comandos. Mira [SECURITY.md](SECURITY.md) (en inglés) para reportar un problema y el [modelo de amenazas](docs/threat-model.md).

## Si algo falla

- **El navegador no abre (WSL, una máquina compartida).** Arranca con `--no-open` y pega el enlace impreso en tu navegador.
- **«Este enlace ya se usó» o una segunda pestaña no muestra nada.** El enlace sirve una vez, para la pestaña que lo usó.
  Detén Atalaya (Ctrl+C) y arráncalo otra vez para un enlace nuevo.
- **Una terminal nueva dice «Workspace not trusted».** Abre esa carpeta una vez con `claude` y acepta el aviso.
- **El puerto está ocupado.** Usa `--port <otro>`.
- **Una terminal dice «actualiza Node» y no puede contestarse.** Los ganchos necesitan Node 24 o más nuevo en el `PATH` que
  ve Claude Code. Revisa `node --version` en esa terminal (un administrador de versiones a veces solo cambia el `PATH` en
  algunos shells) y reiníciala.
- **Windows.** No se soporta: Atalaya usa sockets de Unix y `/bin/sh`. Usa WSL. El comando lo dice y se detiene.
- **No aparece nada.** Revisa que `claude --version` funcione en el mismo shell y prueba primero `--demo`.

## Desarrollo

```sh
npm run verify          # tipos, lint, pruebas con mínimo de cobertura, escaneo de datos personales y de secretos
npm run test:browser    # la página en un Chromium real (npx playwright-core install chromium)
npm run check:pack      # el paquete corre desde node_modules
```

Mira [CONTRIBUTING.md](CONTRIBUTING.md) y el [CHANGELOG](CHANGELOG.md) (en inglés).

## Licencia

Apache-2.0. Mira [LICENSE](LICENSE) y [NOTICE](NOTICE). La página usa la tipografía Schibsted Grotesk, servida por Atalaya
misma, bajo la licencia SIL Open Font 1.1 ([web/fonts/OFL.txt](web/fonts/OFL.txt)).
