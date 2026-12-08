# T20 - Contador de Efeitos

Módulo para Foundry VTT (v13/v14) e o sistema **Tormenta20** que controla a duração de efeitos em atores.

## Como funciona

1. Quando um efeito é adicionado a um ator (condição, efeito de magia, efeito criado na ficha etc.), o mestre recebe uma janela perguntando a duração.
2. O mestre informa **quantos turnos ou rodadas** o efeito dura (ou escolhe "Sem duração").
3. Durante o combate, a cada turno/rodada a contagem diminui. Quando chega a zero, o efeito é **removido automaticamente** e uma mensagem é enviada no chat.

### Unidades

- **Turnos do ator**: conta apenas os turnos do ator afetado. Por padrão, desconta no **fim** do turno dele, e o turno em que o efeito foi aplicado não conta (ex.: aplicado no seu turno com 1 turno de duração = dura até o fim do seu próximo turno). Pode ser mudado para o **início** do turno nas configurações.
- **Rodadas**: desconta a cada nova rodada do combate.

### Outros detalhes

- Se um jogador adicionar o efeito, a janela aparece para o mestre.
- Efeitos "ao usar" do T20 e efeitos filhos de condições (removidos junto com a condição) são ignorados.
- Se o efeito já tiver duração nativa em turnos/rodadas, o valor vem preenchido.
- O Combat Tracker mostra os efeitos com duração e quanto falta; o mestre pode clicar para alterar.
- A ficha do efeito ganha um botão de ampulheta no cabeçalho para definir/alterar a duração.
- Voltar o turno no combate **não** devolve a duração já descontada.
- Fora de combate a contagem não anda.

## Magias sustentadas

Quando uma magia sustentada é lançada pelo sistema Tormenta20, o conjurador recebe a condição **Sustentando** (ligada aos efeitos da magia nos alvos). A partir daí:

1. No **início de cada turno do conjurador**, aparece uma janela listando as magias que ele está sustentando, com o custo de cada uma e os PM disponíveis.
2. A janela aparece para o **jogador dono do personagem** (se estiver conectado); para NPCs ou personagens sem jogador conectado, aparece para o mestre.
3. **Confirmar**: o custo é cobrado dos PM (primeiro dos PM temporários). Se não houver PM suficientes, é preciso desmarcar alguma magia.
4. **Recusar** ("Encerrar todas", desmarcar a magia ou fechar a janela): a condição Sustentando é removida e o sistema encerra os efeitos da magia em todos os alvos.
5. O resultado vai para o chat.

O custo padrão é 1 PM por magia por rodada (configurável). O mestre pode definir um custo diferente para uma magia pelo botão de ampulheta na ficha da condição *Sustentando*. Esta função substitui a mensagem "Sustentar Efeitos" do sistema.

## Configurações

- Perguntar a duração ao adicionar efeitos
- Perguntar apenas em combate
- Unidade padrão (turnos / rodadas)
- Quando contar um turno (fim / início do turno do ator)
- Mensagem quando um efeito acaba (mestre / todos / ninguém)
- Mostrar durações no Combat Tracker (mestre / todos / ninguém)
- Confirmar magias sustentadas a cada rodada
- Custo padrão de sustentação (PM)

## API

```js
game.modules.get("t20-contador-efeito").api.configure(effect); // abre a janela de duração
game.modules.get("t20-contador-efeito").api.getDuration(effect); // { remaining, total, unit, ... }
game.modules.get("t20-contador-efeito").api.requestSustain(actor); // pede a confirmação de sustentação agora
game.modules.get("t20-contador-efeito").api.setSustainCost(effect); // define o custo de uma condição Sustentando
```
