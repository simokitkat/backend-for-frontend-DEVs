import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableShutdownHooks();

  // The manual's cover page: its title and version.
  const config = new DocumentBuilder()
    .setTitle('Registration API')
    .setVersion('1.0')
    .build();

  // Nest reads all your controllers and writes the manual (the OpenAPI JSON).
  const document = SwaggerModule.createDocument(app, config);

  // Serves the manual at a URL: the web page at /docs, the raw JSON at /docs-json.
  SwaggerModule.setup('docs', app, document);

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
