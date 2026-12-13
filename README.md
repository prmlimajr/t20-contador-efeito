# T20 - Contador de Efeitos

Módulo para Foundry VTT (**v14 ou superior**) e o sistema **Tormenta20** que controla a duração de efeitos em atores.

## Como funciona

1. Quando um efeito vai ser adicionado a um ator (condição, efeito de magia, efeito criado na ficha etc.), o mestre recebe uma janela perguntando a duração. **O efeito só é aplicado depois de confirmar a janela**; "Cancelar" ou fechar a janela não aplica o efeito.
2. O mestre informa **quantos turnos ou rodadas** o efeito dura (ou escolhe "Sem duração", que aplica o efeito sem contagem).
3. Durante o combate, a cada turno/rodada a contagem diminui. Quando chega a zero, o efeito é **removido automaticamente** e uma mensagem é enviada no chat.

### Unidades

- **Turnos do ator**: conta apenas os turnos do ator afetado. Por padrão, desconta no **fim** do turno dele, e o turno em que o efeito foi aplicado não conta (ex.: aplicado no seu turno com 1 turno de duração = dura até o fim do seu próximo turno). Pode ser mudado para o **início** do turno nas configurações.
- **Rodadas**: uma rodada vai até o início do próximo turno de **quem estava agindo quando o efeito foi aplicado** (ex.: o último da iniciativa aplica uma condição de 1 rodada; ela dura até o início do próximo turno dele, e não só até a virada da rodada). Efeitos aplicados fora do combate, ou cujo aplicador saiu do combate, descontam na virada da rodada.

### Outros detalhes

- Se um jogador adicionar o efeito, a janela aparece para o mestre, e o efeito é aplicado quando ele confirmar. Sem mestre conectado, o efeito é aplicado direto, sem duração.
- Efeitos "ao usar" do T20 e efeitos filhos de condições (removidos junto com a condição) são ignorados.
- Se o efeito já tiver duração nativa em turnos/rodadas, o valor vem preenchido.
- O Combat Tracker mostra os efeitos com duração e quanto falta; o mestre pode clicar para alterar.
- A ficha do efeito ganha um botão de ampulheta no cabeçalho para definir/alterar a duração.
- Voltar o turno no combate **não** devolve a duração já descontada.
- Fora de combate a contagem não anda.

## Fim da cena

O "Encerrar Cena" do sistema só remove efeitos que têm evento de expiração de cena ou combate. O módulo completa isso: ao encerrar a cena (ou o combate, se a cena segmentada estiver desligada), remove também:

- os efeitos com contagem de turnos/rodadas deste módulo;
- as condições aplicadas sem duração (Caído, Abalado, Atordoado...).

Não são removidas: condições da lista de *condições mantidas* (padrão: morto, inconsciente, sangrando, petrificado, doente, envenenado, fatigado, exausto, sobrecarregado, invisível), condições com duração própria, condições vindas de itens ou de outra condição, e magias sustentadas (essas seguem a sustentação). Vale para os atores do combate ou, sem combate, para os personagens dos jogadores, como no sistema. A lista do que saiu vai para o chat.

## Magias sustentadas

Quando uma magia sustentada é lançada pelo sistema Tormenta20, o conjurador recebe a condição **Sustentando** (ligada aos efeitos da magia nos alvos). O módulo aplica as regras de sustentação:

- **Custo**: sustentar custa sempre **1 PM por magia**, no início de cada turno do conjurador (primeiro dos PM temporários).
- **Confirmação**: no início de cada turno do conjurador aparece uma janela com as magias sustentadas. Ela vai para o **jogador dono do personagem** (se estiver conectado); para NPCs ou personagens sem jogador conectado, vai para o mestre. Desmarcar, clicar em "Encerrar todas" ou fechar a janela encerra a magia, e o sistema remove seus efeitos de todos os alvos.
- **Uma por vez**: só é possível manter uma magia sustentada. Ao lançar outra, a anterior é encerrada automaticamente. Se o personagem tiver um poder que permita sustentar mais, o mestre aumenta o limite pelo botão de mãos com brilho no cabeçalho da ficha do ator (ou da condição *Sustentando*). O botão só aparece em fichas com magias (ou que estejam sustentando algo ou já tenham o limite alterado).
- **Impedido de sustentar**: se no início do turno o conjurador estiver **inconsciente, morto, atordoado, pasmo ou petrificado**, ou **sem PM**, a magia cai sem perguntar.
- **Devoção**: devotos de divindades que proíbem sustentar (padrão: Megalokk, configurável) recebem um aviso ao lançar, e a magia cai no início do turno seguinte. A divindade é lida do campo *Divindade* da ficha.
- **Magias com vários efeitos** (ex.: Orientação, com bônus para aliados e penalidade para inimigos) contam como **uma** magia: todos os efeitos do mesmo lançamento ficam ativos, custam 1 PM juntos e são mantidos ou encerrados juntos.
- O resultado vai para o chat. Esta função substitui a mensagem "Sustentar Efeitos" do sistema.
- Parar de sustentar fora da janela: basta remover a condição *Sustentando* do conjurador.

## Configurações

- Perguntar a duração ao adicionar efeitos
- Perguntar apenas em combate
- Unidade padrão (turnos / rodadas)
- Quando contar um turno (fim / início do turno do ator)
- Mensagem quando um efeito acaba (mestre / todos / ninguém)
- Mostrar durações no Combat Tracker (mestre / todos / ninguém)
- Confirmar magias sustentadas a cada rodada
- Divindades que proíbem sustentar
- Remover efeitos ao fim da cena
- Condições mantidas ao fim da cena

## API

```js
game.modules.get("t20-contador-efeito").api.configure(effect); // abre a janela de duração
game.modules.get("t20-contador-efeito").api.getDuration(effect); // { remaining, total, unit, ... }
game.modules.get("t20-contador-efeito").api.requestSustain(actor); // pede a confirmação de sustentação agora
game.modules.get("t20-contador-efeito").api.setSustainLimit(actor); // define quantas magias o ator pode sustentar
```
