-- ─────────────────────────────────────────────────────────────────────────────
-- Evidencias: archivos de respaldo de una gestión o de un compromiso del tubo,
-- con revisión (aprobación o rechazo) por parte de la jefatura o coordinación.
-- Ejecutar DESPUÉS de 05_mejoras.sql. Es idempotente: se puede repetir.
--     mysql -u root -p sgr_laserena_db < database/06_evidencias.sql
--
-- El archivo NO se guarda en la base: en la base queda su metadato y el nombre
-- interno con que está escrito en disco (carpeta uploads/, fuera del repositorio
-- y fuera de la carpeta pública). Así la base no crece con binarios y el archivo
-- solo se entrega a través de un endpoint que valida sesión, permiso y alcance.
-- ─────────────────────────────────────────────────────────────────────────────
SET NAMES utf8mb4;

DROP PROCEDURE IF EXISTS sgr_agregar_columna;
DELIMITER $$
CREATE PROCEDURE sgr_agregar_columna(IN tabla VARCHAR(64), IN columna VARCHAR(64), IN definicion TEXT)
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.COLUMNS
                  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = tabla AND COLUMN_NAME = columna) THEN
    SET @sgr_sql = CONCAT('ALTER TABLE `', tabla, '` ADD COLUMN `', columna, '` ', definicion);
    PREPARE sgr_st FROM @sgr_sql; EXECUTE sgr_st; DEALLOCATE PREPARE sgr_st;
  END IF;
END$$
DELIMITER ;

CREATE TABLE IF NOT EXISTS `evidencias` (
  `id_evidencia` int NOT NULL AUTO_INCREMENT,
  `codigo` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,          -- EVI-00001
  -- Una evidencia respalda una gestión o un compromiso del tubo, nunca las dos.
  `id_gestion` int DEFAULT NULL,
  `id_tubo` int DEFAULT NULL,
  `nombre_archivo` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL, -- nombre original, saneado
  `archivo` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,        -- nombre interno en disco (aleatorio)
  `tipo` varchar(60) COLLATE utf8mb4_unicode_ci NOT NULL,            -- image/jpeg, image/png, image/webp, application/pdf
  `tamano` int NOT NULL,                                             -- bytes
  `descripcion` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `estado` enum('Pendiente','Aprobada','Rechazada') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Pendiente',
  `observacion_revision` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `id_delegacion` int NOT NULL,
  `id_subido_por` int NOT NULL,
  `id_revisor` int DEFAULT NULL,
  `fecha_revision` datetime DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id_evidencia`),
  UNIQUE KEY `codigo` (`codigo`),
  UNIQUE KEY `archivo` (`archivo`),
  KEY `idx_evidencia_gestion` (`id_gestion`),
  KEY `idx_evidencia_tubo` (`id_tubo`),
  KEY `idx_evidencia_estado` (`id_delegacion`,`estado`),
  CONSTRAINT `fk_evidencia_gestion` FOREIGN KEY (`id_gestion`) REFERENCES `gestiones` (`id_gestion`) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT `fk_evidencia_tubo` FOREIGN KEY (`id_tubo`) REFERENCES `tubo` (`id_tubo`) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT `fk_evidencia_delegacion` FOREIGN KEY (`id_delegacion`) REFERENCES `delegaciones` (`id_delegacion`) ON UPDATE CASCADE,
  CONSTRAINT `fk_evidencia_subido_por` FOREIGN KEY (`id_subido_por`) REFERENCES `usuarios` (`id_usuario`) ON UPDATE CASCADE,
  CONSTRAINT `fk_evidencia_revisor` FOREIGN KEY (`id_revisor`) REFERENCES `usuarios` (`id_usuario`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Resumen de evidencias en la gestión, para no recontar en cada listado.
CALL sgr_agregar_columna('gestiones', 'evidencias_aprobadas', 'tinyint NOT NULL DEFAULT 0');

DROP PROCEDURE IF EXISTS sgr_agregar_columna;
