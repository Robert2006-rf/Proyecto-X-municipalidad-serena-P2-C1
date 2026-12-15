# Matriz SGR en el sistema (reemplaza la planilla Excel)

## Instalación (después de copiar el código)
1. Respaldo: `sudo mysqldump sgr_laserena_db > ~/respaldo_sgr_$(date +%F).sql`
2. Crear tablas (solo agrega, no borra; los cuatro son repetibles):
   `mysql -u root -p sgr_laserena_db < database/03_matriz.sql`
   `mysql -u root -p sgr_laserena_db < database/04_matriz_ampliacion.sql`
   `mysql -u root -p sgr_laserena_db < database/05_mejoras.sql`
   `mysql -u root -p sgr_laserena_db < database/06_evidencias.sql`
3. Cargar período, ítems, cargos y metas: `node scripts/preparar-matriz.js` (simulación) y luego `node scripts/preparar-matriz.js --aplicar`.
   Los roles que ya existen reciben los módulos nuevos sin perder los que tenían.
4. Solo para demostración: `node scripts/preparar-matriz.js --aplicar --clave-demo='...' --datos-demo` crea un usuario por cargo (`apoyo@demo.sgr.cl`, `organizaciones@…`, `social@…`, `planificacion@…`, `servicios@…`, `seguridad@…`, `compras@…`) con gestiones y tubo **ficticios**.
5. (Opcional) Cargar el catálogo de organizaciones desde tu planilla de JJVV, **desde tu computador o el servidor, sin subirla al repositorio**:
   `node scripts/importar-jjvv.js ruta/base_datos_JJVV.xlsx` (simulación) y luego con `--aplicar`.
   Informa organizaciones leídas, repetidas, sin domicilio y sin territorio. Con tu planilla da: 2.709 leídas, 2.708 a cargar, 1 repetida, 22 sin territorio.
6. `pm2 restart sgr-api --update-env`

## Reglas del correo y dónde están implementadas
| # | Regla | Cómo se aplica |
|---|---|---|
| 1 | Si el usuario atendido es el delegado, no puntúa | Casilla «el usuario es el delegado» y detección por nombre contra los delegados de la delegación. Se guarda como gestión, sin puntaje. |
| 2 | Sin nombre y teléfono del usuario, no puntúa | Solo en los ítems marcados «exige contacto» (Metas por cargo). Teléfono validado. Desde la revisión con la municipalidad también se exige el **RUT** del usuario atendido. |
| 3 | Máximo 7 gestiones por día | Por persona y día (parámetro del período). **Supuesto:** las emergencias no cuentan para el tope. |
| 4 | Cierre semanal | La semana anterior se puede ingresar hasta el martes siguiente (parámetro «día de cierre»). También rige para editar y eliminar. Fechas futuras no se aceptan. |
| 5 | Coordinación previa no puntúa | Casilla «es una coordinación previa». |
| 7 | Tope 120 % por ítem | Parámetro del período (`tope_item`). |
| 8 | Felicitaciones y reclamos solo por el delegado, con respaldo formal | Módulo propio; exige medio formal y respaldo; no a sí mismo. Felicitación +10 % (máx. 3); reclamo resta (−20 % o −30 % según cargo). |
| 9 | Licencias, vacaciones y ausencias las ingresa el delegado | Módulo propio; los días ausentes bajan el objetivo del semáforo. |

(Los puntos 6 y 10 del correo son criterios de evaluación, no reglas técnicas, y por eso no se programaron.)

## Puntaje y semáforo
- Ítem: avance ÷ meta, con tope 120 %, por su ponderador. Emergencia: 100 % si hubo al menos una. Tubo: % de gestiones realizadas ÷ meta (80 %).
- Total = suma de ítems + felicitaciones (tope 150 % por colaborador) − reclamos.
- Objetivo de hoy = (días transcurridos − días de ausencia) ÷ días del período. Verde: total ≥ objetivo; Naranjo: ≥ 60 % del objetivo; Rojo: menos. **Supuesto:** días corridos.

## Tubo
Ingresado → Pendiente → En proceso → Realizado, solo hacia adelante. Se crea desde una gestión («ingresar al tubo») o directamente. Es compartido por toda la delegación; solo el responsable (o quien vea al equipo) avanza el estado.

## Cargos y permisos
Apoyo Administrativo, Organizaciones Comunitarias, Gestor Social, Gestión y Planificación, Coordinador de Servicios Comunitarios, Seguridad y Compras. Cada cargo registra y ve lo suyo; «Gestión y Planificación», el Delegado y el Consultor ven al equipo. Metas y períodos los administra la Coordinación desde «Metas por cargo» y «Períodos» (no hay que tocar código).

## Puntos que hay que decidir o revisar con la municipalidad
- **Planilla:** la primera fila de cada hoja trae un 100 % fijo escrito a mano; aquí el avance se calcula de las gestiones registradas.
- **Conflicto 120 % / 150 %:** el correo habla de 120 % y la planilla de 150 %. Se aplicó 120 % por ítem y 150 % como tope total por colaborador (ambos configurables). Con los ponderadores actuales el máximo real es 149 %.
- **Gestión y Planificación:** sus ponderadores suman 85 %, no 100 %. Se respetó la planilla y el sistema muestra una advertencia.
- **Compras:** la planilla no trae metas; no puede registrar gestiones hasta que se carguen.
- **Gestor Social:** en la planilla las columnas de las gestiones 3 a 5 están desplazadas; se tomaron los valores por su encabezado.
- Los ítems marcados «exige contacto» son una propuesta; se ajustan en «Metas por cargo».

## Ampliación (segunda parte)
- **Código de la matriz:** cada gestión recibe `ÁREA + mes + día + número` (ej. `APA711`), donde el número es correlativo del funcionario en el período. Las gestiones del Gestor Social llevan `SOC-00001` en vez de `GES-00001`, y el tubo muestra ese enlace.
- **Foto e imagen verificada:** la gestión guarda el código de la foto; solo la jefatura (quien registra felicitaciones y reclamos) marca la imagen como verificada, nunca el propio funcionario. **Decisión:** la planilla no explica qué significa el «100» de «Imagen verificada = SI», así que por defecto la verificación es una marca que no cambia el puntaje. Si la municipalidad quiere que solo cuenten las verificadas, se activa en el período («Solo cuentan las gestiones con imagen verificada») sin tocar código.
- **Tubo de cartas (Oficina de Partes):** módulo con código `CAR-00001`, estados En proceso / Aprobada / Finalizada / No aplica, pronunciamiento, derivación y resumen por estado (el total no cuenta «No aplica», como en la planilla). Lo registra la jefatura; los cargos lo ven.
- **Catálogo de organizaciones:** juntas de vecinos, clubes y centros de madres, con importador. El tubo permite buscar la organización al escribir; completa el solicitante y el territorio. No se puede borrar una organización que está en uso.
- **Cargo Delegado:** el descriptor lo incluye, pero la matriz no trae metas para él, así que no se inventaron: se cargan desde «Metas por cargo» cuando la municipalidad las defina.

## Tercera parte: cambios pedidos en la revisión con la Municipalidad
Todo lo de esta sección se instala con `database/05_mejoras.sql`.

- **RUT obligatorio en las consultas.** El ingreso de atención ciudadana ahora exige el RUT del solicitante, validado con su dígito verificador y guardado normalizado (`12345678-5`). Sin RUT no se puede registrar la atención: es lo que permite identificar al vecino y evitar que la misma consulta se cargue muchas veces. En el **registro de gestiones** el RUT se pide en los ítems marcados «exige contacto», y su ausencia hace que la gestión se guarde **sin puntaje**, igual que faltaba el nombre o el teléfono (regla 2).
- **Directiva de las organizaciones.** Módulo nuevo «Directiva de organizaciones»: una fila por integrante, con cargo (Presidente, Vicepresidente, Secretario, Tesorero, Director, Delegado, Otro), nombre, RUT, teléfono, correo y el período de vigencia. Se busca la organización escribiendo las primeras letras. La mantiene el cargo **Organizaciones Comunitarias** y la jefatura; el resto solo la consulta. Al borrar una organización se borra su directiva.
- **Tubo en dos vistas.** El tubo de trabajo se puede ver como **tablero** (columnas) o como **grilla** (filas para leer y comparar). La elección queda guardada en el navegador de cada usuario.
- **Arrastrar y soltar.** En el tablero, las tarjetas se mueven a la columna siguiente arrastrándolas. Solo se aceptan saltos de un paso hacia adelante: la interfaz no deja soltar en una columna anterior y el servidor aplica la misma regla, así que arrastrar nunca otorga un permiso que no se tiene. El botón de avanzar sigue existiendo para quien prefiera usarlo o no pueda arrastrar.
- **No se agenda en el pasado.** La fecha de compromiso del tubo no puede ser anterior a hoy, ni al crear ni al cambiarla. Editar otros campos de una gestión antigua sigue funcionando: la regla solo se aplica cuando la fecha cambia.
- **Período visible.** La barra superior muestra siempre el período de la matriz en el que se está trabajando, con el día corrido del trimestre y el avance que corresponde a la fecha. Si hoy no cae dentro de ningún período activo lo dice, porque sin período no se pueden registrar gestiones. Lo ve cualquier usuario autenticado: es contexto de la sesión, no un módulo con permisos.

## Cuarta parte: cierre del proyecto (diciembre)

Se instala con `database/06_evidencias.sql`.

- **Evidencias con archivo.** Antes la gestión guardaba un «código de foto» escrito a mano; ahora se adjunta el archivo. Una evidencia respalda una gestión o un compromiso del tubo, nunca las dos. Se aceptan JPG, PNG, WEBP y PDF de hasta 5 MB.
- **Aprobación por la jefatura.** Cada evidencia nace *Pendiente* y la jefatura la aprueba o la rechaza indicando el motivo. **Nadie puede revisar una evidencia que subió él mismo.** Aprobar la evidencia es lo que marca la gestión como verificada: reemplaza el botón «Verificar» suelto que existía antes.
- **Desde el teléfono.** El menú se repliega, los controles respetan el mínimo de 44 px y el botón «Tomar foto» abre la cámara. La foto se reduce a 1600 px antes de subirla, así que una captura de teléfono viaja en decenas de KB en vez de varios MB.
- **Selector de trimestre.** La barra superior permite cambiar de período; el semáforo, la vista de equipo y su exportación responden al trimestre elegido. Un trimestre ya terminado exige el 100 %.
- **Aviso de cargo del vecino.** Al escribir el RUT en el ingreso de atención o en el registro de gestiones, el sistema avisa si esa persona ocupa un cargo en alguna organización comunitaria («Camila Rojas Fuentes es Presidente de Junta de Vecinos Las Acacias»).
- **Derivación al tubo corregida.** Al marcar «ingresar al tubo», el compromiso se crea con el solicitante y su RUT, con ámbito EXT si se atendió a un vecino (antes siempre decía INT) y con una fecha de compromiso a 7 días, porque un compromiso sin plazo no se puede seguir.

### Seguridad de los archivos
Son decisiones deliberadas, documentadas para la sección 6 del informe:

| Riesgo | Control |
|---|---|
| Subir un ejecutable disfrazado de imagen | Se comprueban los primeros bytes del archivo contra el tipo declarado; un PDF renombrado a `.png` se rechaza |
| Escribir fuera de la carpeta (`../../etc/passwd`) | El nombre en disco es aleatorio (32 hex + extensión); el nombre del usuario solo se guarda como texto |
| Servir el archivo como página | Los archivos viven fuera de `src/public`; se entregan por un endpoint que valida sesión, permiso y delegación, con `X-Content-Type-Options: nosniff` |
| Agotar el disco o la memoria | Tope de 5 MB por archivo, validado antes de decodificar; el límite de JSON se amplía solo en la ruta de evidencias |
| Ver evidencias de otra delegación | El alcance se aplica en la consulta, no en la interfaz |
| Auto-aprobarse el respaldo | El servidor rechaza la revisión cuando el revisor es quien subió el archivo |

## Pendiente
- Los puntos 6 y 10 del correo son criterios de evaluación, no reglas técnicas, y no se programaron.
- Las cartas no puntúan en la matriz (la planilla no las pondera).
- **Datos personales:** la planilla real trae nombres y teléfonos; no deben subirse al repositorio.
