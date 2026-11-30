FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY nginx/public.conf.template /etc/nginx/templates/public.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
# The public entrance's page: its own build, nothing of the full page.
COPY --from=build /app/dist-public /usr/share/nginx/public
